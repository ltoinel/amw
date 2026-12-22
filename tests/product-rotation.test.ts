/**
 * The draw of the custom products (src/server/ProductRotation.ts). Seeds make every draw repeatable.
 */

import { rotateProducts, type ProductFigures } from '../src/server/ProductRotation';

const LIST = Array.from({ length: 10 }, (_, i) => `B00000000${i}`);

/** The share of the first cards each item gets over many draws. */
function firstShares(items: string[], figures: Map<string, ProductFigures>, draws = 4000): Map<string, number> {
  const shares = new Map(items.map(item => [item, 0]));
  for (let i = 0; i < draws; i++) {
    const [first] = rotateProducts(items, figures, `seed-${i}`);
    shares.set(first, (shares.get(first) as number) + 1 / draws);
  }
  return shares;
}

describe('rotateProducts', () => {
  it('keeps every product once, in the same order for the same seed', () => {
    const order = rotateProducts([...LIST, LIST[0]], new Map(), 'page:1');
    expect([...order].sort()).toEqual(LIST);
    expect(rotateProducts(LIST, new Map(), 'page:1')).toEqual(order);
    expect(rotateProducts([], new Map(), 'page:1')).toEqual([]);
  });

  it('gives every product the same chance without figures', () => {
    for (const share of firstShares(LIST, new Map()).values()) {
      expect(share).toBeGreaterThan(0.07);
      expect(share).toBeLessThan(0.13);
    }
  });

  it('prefers the best click-through rate over the most clicks', () => {
    const shares = firstShares(['MOST_CLICKS', 'BEST_RATE'], new Map([
      ['MOST_CLICKS', { impressions: 10000, clicks: 100 }],
      ['BEST_RATE', { impressions: 1000, clicks: 40 }],
    ]));
    expect(shares.get('BEST_RATE')).toBeGreaterThan(0.95);
  });

  it('keeps a chance for a product just added', () => {
    const shares = firstShares(['KNOWN', 'NEW'], new Map([['KNOWN', { impressions: 5000, clicks: 100 }]]));
    expect(shares.get('NEW')).toBeGreaterThan(0.1);
    expect(shares.get('NEW')).toBeLessThan(0.6);
  });

  it('accepts more clicks than displays, which a blocked view beacon leaves', () => {
    const order = rotateProducts(LIST, new Map([[LIST[3], { impressions: 0, clicks: 5 }]]), 'page:1');
    expect(order[0]).toBe(LIST[3]);
  });

  it('settles on the product readers click the most, as the figures come in', () => {
    const rateOf = (item: string) => (item === LIST[7] ? 0.05 : 0.01);
    const figures = new Map<string, ProductFigures>(LIST.map(item => [item, { impressions: 0, clicks: 0 }]));
    let lastShown = 0;
    // Expected clicks rather than random ones: the test must not depend on luck
    for (let view = 0; view < 20000; view++) {
      const [shown] = rotateProducts(LIST, figures, `view-${view}`);
      const seen = figures.get(shown) as ProductFigures;
      seen.impressions++;
      seen.clicks = Math.floor(seen.impressions * rateOf(shown));
      if (view >= 15000 && shown === LIST[7]) lastShown++;
    }
    expect(lastShown / 5000).toBeGreaterThan(0.9);
    // The last of the list was not left out for being last
    expect((figures.get(LIST[9]) as ProductFigures).impressions).toBeGreaterThan(20);
  });
});
