/**
 * Browser end-to-end tests: a third-party page embeds the widget exactly like
 * a blog would, and Chromium, Firefox and WebKit (Safari) render it against the real server and mock API.
 */

import AxeBuilder from '@axe-core/playwright';
import { expect, Page, test } from '@playwright/test';
import { WIDGET_THEMES } from '../../../src/server/Settings';
import { AmwServer, startAmwServer } from '../support/amwServer';
import { ASIN_MALICIOUS, MALICIOUS_TITLE, MockAmazonApi, startMockAmazonApi } from '../support/mockAmazonApi';

// widget.js derives its API URL from window.location.origin + "/item",
// so the server must use that path and the page must share its origin.
const WIDGET_PATH = '/item';

let mock: MockAmazonApi;
let amw: AmwServer;

test.beforeAll(async () => {
  mock = await startMockAmazonApi();
  amw = await startAmwServer({ mockApiUrl: mock.url, config: { Server: { path: WIDGET_PATH, metrics: true } } });
});

test.afterAll(async () => {
  await amw?.stop();
  await mock?.close();
});

/**
 * Serve a static article from the AMW origin (intercepted, nothing on disk)
 * and fail the test on any dialog, the usual XSS proof-of-concept signal.
 */
async function openArticle(page: Page, widgetsHtml: string): Promise<void> {
  const articleUrl = `${amw.origin}/blog/article.html`;
  await page.route(articleUrl, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html>
      <html lang="en">
        <head><meta charset="utf-8"><title>My blog post</title></head>
        <body>
          <h1>My favourite gadget</h1>
          ${widgetsHtml}
          <script src="${WIDGET_PATH}/widget.js"></script>
        </body>
      </html>`
  }));
  page.on('dialog', dialog => {
    throw new Error(`Unexpected dialog: ${dialog.message()}`);
  });
  await page.goto(articleUrl);
}

async function expectNoScriptInjection(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __amwXss?: boolean }).__amwXss)).toBeUndefined();
}

test('renders the product card of an embedded widget', async ({ page }) => {
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');

  const widget = page.locator('#B08N5WRWNW');
  await expect(widget.locator('.amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');
  await expect(widget.locator('.amw-widget-price')).toContainText('49,99 €');
  await expect(widget.locator('.amw-widget-badge')).toContainText('-17%');

  const link = widget.locator('a.amw-widget-main-link');
  await expect(link).toHaveAttribute('href', /^https:\/\/www\.amazon\.fr\/dp\/B08N5WRWNW\?tag=e2e-21/);
  await expect(link).toHaveAttribute('rel', /\bsponsored\b/);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(widget.locator('img.amw-widget-img')).toHaveAttribute('src', /^https:\/\//);
});

test('neutralizes javascript: URLs and HTML returned by the API', async ({ page }) => {
  await openArticle(page, `<div class="amw" id="${ASIN_MALICIOUS}"></div>`);

  const widget = page.locator(`#${ASIN_MALICIOUS}`);
  const caption = widget.locator('.amw-widget-caption');
  await expect(caption).toHaveText(MALICIOUS_TITLE);
  await expect(caption.locator('img')).toHaveCount(0);

  // safeUrl() falls back to inert values instead of keeping the javascript: URLs
  await expect(widget.locator('a.amw-widget-main-link')).toHaveAttribute('href', '#');
  await expect(widget.locator('img.amw-widget-img')).toHaveAttribute('src', '');
  await expectNoScriptInjection(page);
});

test('does not execute markup smuggled in the element id', async ({ page }) => {
  const maliciousId = '"><img src=x onerror="window.__amwXss=true">';
  const escapedId = maliciousId.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  await openArticle(page, `<div class="amw" id="${escapedId}"></div>`);

  // The server rejects an id that is not an ASIN (400), so the widget ends on its error placeholder
  const widget = page.locator('div.amw-widget').first();
  await expect(widget.locator('.amw-widget-error')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expectNoScriptInjection(page);
});

test('styles the card with the stylesheet served next to widget.js', async ({ page }) => {
  const stylesheet = page.waitForResponse(response => /\/widget(\.[0-9a-f]{10})?\.css$/.test(new URL(response.url()).pathname));
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');

  expect((await stylesheet).status()).toBe(200);
  const widget = page.locator('#B08N5WRWNW');
  await expect(widget.locator('.amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');
  await expect(widget).toHaveCSS('border-radius', '12px');
  await expect(page.locator('style')).toHaveCount(0);
});

test('has no serious or critical accessibility violation on the rendered card', async ({ page }) => {
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');
  await expect(page.locator('#B08N5WRWNW .amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');

  const results = await new AxeBuilder({ page })
    .include('#B08N5WRWNW')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(violation => ['serious', 'critical'].includes(violation.impact ?? ''));

  expect(blocking.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`)).toEqual([]);
  // The link is named by the title, the price and the notice, not by the whole card
  await expect(page.locator('#B08N5WRWNW a.amw-widget-main-link'))
    .toHaveAccessibleName(/^E2E product B08N5WRWNW 49,99 € -17% off \(sponsored link, opens in a new tab\)$/);
});

test('shows a keyboard focus indicator on the card link', async ({ page }) => {
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');
  await expect(page.locator('#B08N5WRWNW .amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');

  await page.keyboard.press('Tab');
  const link = page.locator('#B08N5WRWNW a.amw-widget-main-link');
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('outline-style', 'solid');
  await expect(link).toHaveCSS('outline-width', '3px');
});

/**
 * The beacons the server accepted, from its metrics: Playwright does not report the ones Chromium
 * sends while it leaves a page.
 */
async function acceptedBeacons(name: 'click' | 'view'): Promise<number> {
  const metrics = await (await fetch(`${amw.baseUrl}/metrics`)).text();
  const line = metrics.split('\n').find(entry => entry.startsWith('amw_http_requests_total{') &&
    entry.includes(`route="${WIDGET_PATH}/${name}"`) && entry.includes('status="204"'));
  return line ? Number(line.split(' ').pop()) : 0;
}

test('keeps every theme inside the card, on desktop and mobile widths', async ({ page }) => {
  test.slow();
  // Without its image, the card hides the frame it would check
  await page.route('https://m.media-amazon.com/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="red"/></svg>'
  }));
  const themes = WIDGET_THEMES.filter(theme => theme !== 'default');
  await openArticle(page, `${themes.map(theme => `<link rel="stylesheet" href="${WIDGET_PATH}/themes/${theme}.css">`).join('')}
    <div class="amw" id="B08N5WRWNW"></div>`);
  const card = page.locator('#B08N5WRWNW');
  await expect(card.locator('.amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');
  await card.locator('.amw-widget-caption').evaluate(caption => { caption.textContent = 'A very long product title '.repeat(6); });

  for (const width of [760, 375]) {
    await page.setViewportSize({ width, height: 800 });
    for (const theme of WIDGET_THEMES) {
      const problems = await card.evaluate((element, name) => {
        element.setAttribute('data-amw-theme', name);
        const outer = element.getBoundingClientRect();
        const title = element.querySelector('.amw-widget-title') as HTMLElement;
        const lines = title.clientHeight / parseFloat(getComputedStyle(title).lineHeight);
        const outside = ['.amw-widget-img', '.amw-widget-title', '.amw-widget-price', '.amw-widget-btn-warning', '.amw-widget-disclosure'].filter(selector => {
          const box = (element.querySelector(selector) as HTMLElement).getBoundingClientRect();
          return box.width === 0 || box.height === 0 || box.left < outer.left - 1 || box.right > outer.right + 1 ||
            box.top < outer.top - 1 || box.bottom > outer.bottom + 1;
        });
        return [
          ...outside.map(selector => `${selector} missing or outside the card`),
          ...(Math.round(lines) === 2 ? [] : [`title on ${lines} lines`]),
          ...(document.documentElement.scrollWidth > window.innerWidth ? ['page scrolls sideways'] : [])
        ];
      }, theme);
      expect(problems, `${theme} at ${width}px`).toEqual([]);
    }
  }
});

test('opens Amazon in a new tab and reports the click', async ({ page, context }) => {
  await context.route('https://www.amazon.fr/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Amazon</title>' }));
  const before = await acceptedBeacons('click');
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');
  await expect(page.locator('#B08N5WRWNW .amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');

  const popup = context.waitForEvent('page');
  await page.locator('#B08N5WRWNW .amw-widget-title').click();
  expect((await popup).url()).toMatch(/^https:\/\/www\.amazon\.fr\/dp\/B08N5WRWNW\?tag=e2e-21/);
  await expect.poll(() => acceptedBeacons('click')).toBe(before + 1);
});

test('counts a view even when the reader leaves at once', async ({ page }) => {
  const before = await acceptedBeacons('view');
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');
  await expect(page.locator('#B08N5WRWNW .amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');

  // Before the delay that groups the views: only pagehide can send this one
  await page.goto(`${amw.baseUrl}/health`);
  await expect.poll(() => acceptedBeacons('view')).toBe(before + 1);
});

test('loads a card far down the page only when the reader comes near', async ({ page }) => {
  const products: string[] = [];
  page.on('request', request => { if (request.url().includes('/product')) products.push(request.url()); });
  await openArticle(page, '<div style="height: 5000px">Text</div><div class="amw" id="B08N5WRWNW"></div>');
  const card = page.locator('#B08N5WRWNW');
  await expect(card).toHaveClass(/amw-widget-lazy/);
  await page.waitForTimeout(500);
  expect(products).toEqual([]);

  const reserved = await card.evaluate(element => element.getBoundingClientRect().height);
  await card.scrollIntoViewIfNeeded();
  await expect(card.locator('.amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');
  // The text around the card must not move when the product arrives
  expect(await card.evaluate(element => element.getBoundingClientRect().height)).toBe(reserved);
});

test('plays the appearance effects together, then leaves the card visible', async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { AMW_EFFECT: 'slide+zoom+shine' }); });
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');
  const card = page.locator('#B08N5WRWNW');
  await expect(card).toHaveClass(/amw-effect-slide/);

  const names = await card.evaluate(element => getComputedStyle(element).animationName);
  expect(names).toContain('amw-slide-in');
  expect(names).toContain('amw-zoom-in');
  await expect.poll(() => card.evaluate(element => element.getAnimations({ subtree: true })
    .filter(animation => animation.playState === 'running').length)).toBe(0);
  await expect(card).toHaveCSS('opacity', '1');
  await expect(card).toHaveCSS('translate', 'none');
});

test('reveals the discount and sweeps the button only once the reader is there', async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { AMW_EFFECT: 'reveal+dwell' }); });
  // Close enough to load, not in view yet
  await openArticle(page, '<div style="height: calc(100vh - 20px)">Text</div><div class="amw" id="B08N5WRWNW"></div><div style="height: 2000px"></div>');
  const card = page.locator('#B08N5WRWNW');
  const price = card.locator('.amw-widget-new-price');
  await expect(price).toHaveText('49,99 €');
  await page.waitForTimeout(1800);
  await expect(card).not.toHaveClass(/amw-play/);
  await expect(price).toHaveCSS('opacity', '0');
  const reserved = await card.evaluate(element => element.getBoundingClientRect().height);

  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(card).toHaveClass(/amw-play-reveal/);
  await expect(card).not.toHaveClass(/amw-play-dwell/);
  await expect(card).toHaveClass(/amw-play-dwell/);
  await expect.poll(() => card.evaluate(element => element.getAnimations({ subtree: true })
    .filter(animation => animation.playState !== 'finished').length)).toBe(0);

  await expect(price).toHaveCSS('opacity', '1');
  await expect(card.locator('.amw-widget-badge')).toHaveCSS('opacity', '1');
  await expect(card.locator('.amw-widget-old-price')).toBeHidden();
  expect(await card.evaluate(element => element.getBoundingClientRect().height)).toBe(reserved);
});

test('works when the browser blocks the storage of the site', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  });
  await openArticle(page, '<div class="amw" id="B08N5WRWNW"></div>');
  await expect(page.locator('#B08N5WRWNW .amw-widget-caption')).toHaveText('E2E product B08N5WRWNW');
  expect(errors).toEqual([]);
});
