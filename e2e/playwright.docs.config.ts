import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Screenshots of the web app for the documentation (`pnpm docs:shots`): the same isolated stack as
 * the browser tests, writing PNGs to website/docs-src/images (English and tr/) and the landing
 * page's editor picture to website/assets. Run `pnpm docs:site` afterwards.
 */
export default defineConfig({
  ...base,
  testDir: './docs',
  reporter: 'list',
  use: { ...base.use, deviceScaleFactor: 2, trace: 'off', screenshot: 'off' },
});
