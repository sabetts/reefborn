import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results/artifacts',
  use: {
    headless: true,
    browserName: 'chromium',
    baseURL: 'http://127.0.0.1:4173',
    screenshot: 'off',
    video: 'off',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node tools/serve.mjs --port 4173 --quiet',
    url: 'http://127.0.0.1:4173/health',
    reuseExistingServer: true,
    timeout: 30_000,
  },
  projects: [
    {
      name: 'desktop',
      use: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    },
    {
      name: 'mobile',
      use: { ...devices['iPhone 13'], browserName: 'chromium' },
    },
    {
      // small Android-class phone to guard the tightest HUD layout
      name: 'small',
      use: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, browserName: 'chromium' },
    },
  ],
});
