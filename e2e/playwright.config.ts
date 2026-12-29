import { defineConfig } from '@playwright/test';

/**
 * Browser tests of the web UI against an isolated stack: the API on the Botream_E2E database
 * (port 3200) and a Vite dev server proxying to it (port 5175). The installed Chrome is used,
 * so no browser download is needed.
 */
// Its own database: the server tests reset Botream_Test, which would sign these tests out midway.
// Every process started from here (servers, seed, db tasks, workers) inherits it.
process.env.TEST_DATABASE_NAME = 'Botream_E2E';

const API_PORT = 3200;
const WEB_PORT = 5175;

export default defineConfig({
  testDir: './tests',
  globalSetup: './support/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'npx tsx --conditions=@botream/source ../e2e/support/start-api.ts',
      cwd: '../server',
      url: `http://localhost:${API_PORT}/api/system/health`,
      env: { E2E_API_PORT: String(API_PORT), E2E_WEB_PORT: String(WEB_PORT) },
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
      timeout: 120_000,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      cwd: '../client',
      url: `http://localhost:${WEB_PORT}`,
      env: { VITE_API_TARGET: `http://localhost:${API_PORT}` },
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
      timeout: 120_000,
    },
  ],
});
