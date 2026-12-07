import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= fileURLToPath(new URL('./.playwright-browsers', import.meta.url));

// QA_PROGRAMME=1..4 (Physiotherapy, Occupational Therapy, Radiography, Nursing) runs every project with accounts and content of that
// programme, for example `QA_PROGRAMME=3 npm run test:browser -- --project=firefox`. Needs the Docker development app. Edge is Chromium;
// real Safari stays a manual check.
export default defineConfig({
  testDir: './tests/browser',
  globalSetup: './tests/browser/setup.mjs',
  globalTeardown: './tests/browser/teardown.mjs',
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    baseURL: process.env.QA_BASE_URL || 'http://localhost:5173',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    { name: 'edge', use: { browserName: 'chromium', channel: 'msedge' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
