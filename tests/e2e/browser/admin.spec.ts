/**
 * Browser end-to-end tests of the administration portal: the built Vue application, served by the
 * real server with its Content-Security-Policy, which the component tests in jsdom cannot check.
 */

import AxeBuilder from '@axe-core/playwright';
import { expect, Page, test } from '@playwright/test';
import { AmwServer, isRedisReachable, startAmwServer } from '../support/amwServer';
import { MockAmazonApi, startMockAmazonApi } from '../support/mockAmazonApi';

const PASSWORD = 'e2e-admin-password';
const VIEWS = ['overview', 'products', 'pages', 'notfound', 'abtests', 'stuffing', 'custom', 'deals', 'sites', 'settings', 'quota', 'aicost'];

let mock: MockAmazonApi;
let amw: AmwServer;

test.beforeAll(async () => {
  // As in cache.e2e.test.ts: without Redis, the views show their notice instead of figures
  const redis = await isRedisReachable();
  mock = await startMockAmazonApi();
  amw = await startAmwServer({
    mockApiUrl: mock.url,
    config: {
      Server: { allowedSites: ['blog.example'] },
      Admin: { enabled: true },
      Redis: redis ? { enabled: true, host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT) || 6379 } : {}
    },
    env: { AMW_ADMIN_PASSWORD: PASSWORD }
  });
});

test.afterAll(async () => {
  await amw?.stop();
  await mock?.close();
});

async function signIn(page: Page): Promise<void> {
  await page.goto(`${amw.baseUrl}/admin/`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#view-panel')).toBeVisible();
}

async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return results.violations
    .filter(violation => ['serious', 'critical'].includes(violation.impact ?? ''))
    .map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`);
}

test('refuses a wrong password, then signs in and out', async ({ page }) => {
  await page.goto(`${amw.baseUrl}/admin/`);
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Invalid password');

  await signIn(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Password')).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`opens every view without error nor serious accessibility violation (${colorScheme})`, async ({ page }) => {
    test.slow();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    // Includes what the Content-Security-Policy blocks
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto(`${amw.baseUrl}/admin/`);
    expect(await seriousViolations(page), 'login').toEqual([]);
    await signIn(page);

    for (const view of VIEWS) {
      await page.goto(`${amw.baseUrl}/admin/#/${view}`);
      await expect(page.locator('#view-panel')).not.toContainText('Loading…');
      expect(await seriousViolations(page), view).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}
