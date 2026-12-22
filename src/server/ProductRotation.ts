/**
 * Order in which the cards show the custom products: a random draw that favours the products
 * clicked the most for the times they were displayed.
 * ----------------------------------------------
 * Amazon Modern Widgets (AMW).
 *
 * @author : Ludovic Toinel <ludovic@toinel.com>
 * @src : https://github.com/ltoinel/amw
 */

import { createHash } from "crypto";

interface ProductFigures {
  impressions: number;
  clicks: number;
}

/** Uniform numbers in ]0, 1[, always the same for a seed (mulberry32). */
function randomOf(seed: string): () => number {
  let state = createHash('sha1').update(seed).digest().readUInt32BE(0);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return (((mixed ^ (mixed >>> 14)) >>> 0) + 0.5) / 2 ** 32;
  };
}

/** A draw of the Gamma distribution (Marsaglia and Tsang), for a shape of 1 at least. */
function drawGamma(shape: number, random: () => number): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const normal = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
    const v = (1 + c * normal) ** 3;
    if (v > 0 && Math.log(random()) < normal * normal / 2 + d - d * v + d * Math.log(v)) {
      return d * v;
    }
  }
}

/**
 * Thompson sampling: each product draws a click-through rate among those its figures make likely,
 * and the highest draws come first. Without figures the order is purely random. The more a product
 * is displayed, the closer its draws get to its real rate, so the best ones take over, while a
 * product little displayed still draws a high rate now and then and keeps its chance.
 *
 * @param figures By item. One without figures (new product, banner) draws around the rate of the list.
 * @param seed The same seed gives the same order: the cards of a page, requested one by one, must
 * not show the same product twice.
 */
function rotateProducts(items: string[], figures: ReadonlyMap<string, ProductFigures>, seed: string): string[] {
  const unique = [...new Set(items)];
  // A blocked view beacon must not give a product more clicks than displays
  const known = unique.map(item => {
    const { impressions = 0, clicks = 0 } = figures.get(item) ?? {};
    return { item, clicks, misses: Math.max(0, impressions - clicks) };
  });
  const clicks = known.reduce((sum, product) => sum + product.clicks, 0);
  const misses = known.reduce((sum, product) => sum + product.misses, 0);
  // Every product starts with one click at the rate of the list: starting from an even chance of
  // a click, far above real rates, would let the products never displayed crush the others
  const priorMisses = Math.max(1, (misses + 1) / (clicks + 1));
  return known
    .map(product => {
      const random = randomOf(`${seed}:${product.item}`);
      const hit = drawGamma(1 + product.clicks, random);
      return { item: product.item, rate: hit / (hit + drawGamma(priorMisses + product.misses, random)) };
    })
    .sort((a, b) => b.rate - a.rate)
    .map(({ item }) => item);
}

export { rotateProducts };
export type { ProductFigures };
