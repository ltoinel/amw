import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './browser',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    trace: 'retain-on-failure'
  },
  outputDir: '../../test-results/e2e-browser',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The widget runs in the browser of every reader; WebKit is the engine of Safari
    { name: 'firefox', testMatch: 'widget.spec.ts', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testMatch: 'widget.spec.ts', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-safari', testMatch: 'widget.spec.ts', use: { ...devices['iPhone 15'] } }
  ]
});
