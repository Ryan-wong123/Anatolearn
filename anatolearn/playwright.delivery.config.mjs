import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Browser test of compressed model delivery copies on local storage. Starts its own backend and Vite server (ports 5059 and 5177)
// and needs a Postgres database (DATABASE_URL). Set E2E_CHROMIUM_PATH to use an installed Chromium. The Vite dev server does not
// apply the nginx Content-Security-Policy; that is checked separately (see docs/testing_log.md).
const BACKEND_PORT = 5059, FRONTEND_PORT = 5177;
const databaseUrl = process.env.DATABASE_URL || 'postgres://anatolearn:password@localhost:5432/anatolearn';
export const PUBLIC_DIR = join(tmpdir(), 'anatolearn-delivery-e2e-public');
process.env.DATABASE_URL = databaseUrl;
process.env.DELIVERY_E2E_PUBLIC_DIR = PUBLIC_DIR;

export default defineConfig({
  testDir: './tests/e2e-delivery',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: [
    {
      command: 'node src/server.js',
      cwd: './backend',
      url: `http://localhost:${BACKEND_PORT}/api/programs`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(BACKEND_PORT), DATABASE_URL: databaseUrl, JWT_SECRET: 'delivery-e2e-secret-0123456789abcdef0123456789', PUBLIC_DIR,
        FRONTEND_ORIGINS: `http://localhost:${FRONTEND_PORT}`, DISABLE_RATE_LIMIT: 'true', MFA_REQUIRED: 'false', NODE_ENV: 'development',
      },
    },
    {
      command: `npx vite --port ${FRONTEND_PORT} --strictPort`,
      url: `http://localhost:${FRONTEND_PORT}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { BACKEND_URL: `http://localhost:${BACKEND_PORT}` },
    },
  ],
});
