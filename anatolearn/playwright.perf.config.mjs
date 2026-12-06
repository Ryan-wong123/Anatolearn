import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Model load-time benchmark (SC-006). Starts its own backend and Vite server like playwright.e2e.config.mjs,
// on different ports, and needs only a Postgres database (DATABASE_URL). Set E2E_CHROMIUM_PATH to use an installed Chromium.
const BACKEND_PORT = 5056, FRONTEND_PORT = 5175;
const databaseUrl = process.env.DATABASE_URL || 'postgres://anatolearn:password@localhost:5432/anatolearn';
const jwtSecret = process.env.JWT_SECRET || 'perf-only-secret-0123456789abcdef0123456789';
process.env.DATABASE_URL = databaseUrl;
const publicDir = join(tmpdir(), 'anatolearn-perf-public');
process.env.PERF_PUBLIC_DIR = publicDir;

export default defineConfig({
  testDir: './tests/performance',
  testMatch: /.*\.spec\.mjs/,
  workers: 1,
  timeout: 180_000,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    viewport: { width: 1280, height: 900 },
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
        PORT: String(BACKEND_PORT), DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret, PUBLIC_DIR: publicDir,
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
