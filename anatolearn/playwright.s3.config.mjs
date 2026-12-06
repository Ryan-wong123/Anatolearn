import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Browser test of S3 delivery with presigned links. Starts its own backend (STORAGE_DRIVER=s3) and Vite server and needs an
// S3-compatible endpoint (S3_TEST_ENDPOINT, e.g. a MinIO or moto server) plus a Postgres database (DATABASE_URL).
// Set E2E_CHROMIUM_PATH to use an installed Chromium. It does not touch the Docker development app.
const BACKEND_PORT = 5058, FRONTEND_PORT = 5176;
const endpoint = process.env.S3_TEST_ENDPOINT || 'http://localhost:5099';
const databaseUrl = process.env.DATABASE_URL || 'postgres://anatolearn:password@localhost:5432/anatolearn';
const jwtSecret = process.env.JWT_SECRET || 's3-e2e-only-secret-0123456789abcdef0123456789';
process.env.DATABASE_URL = databaseUrl;
process.env.S3_TEST_ENDPOINT = endpoint;

export default defineConfig({
  testDir: './tests/e2e-s3',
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
        PORT: String(BACKEND_PORT), DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret, PUBLIC_DIR: join(tmpdir(), 'anatolearn-s3-e2e-public'),
        FRONTEND_ORIGINS: `http://localhost:${FRONTEND_PORT}`, DISABLE_RATE_LIMIT: 'true', MFA_REQUIRED: 'false', NODE_ENV: 'development',
        STORAGE_DRIVER: 's3', S3_BUCKET: 'anatolearn-e2e', AWS_REGION: 'us-east-1', S3_ENDPOINT: endpoint,
        AWS_ACCESS_KEY_ID: process.env.S3_TEST_ACCESS_KEY || 'test', AWS_SECRET_ACCESS_KEY: process.env.S3_TEST_SECRET_KEY || 'test',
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
