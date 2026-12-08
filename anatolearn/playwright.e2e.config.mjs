import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// Self-contained browser tests: starts its own backend and Vite server, so it needs only a Postgres database
// (DATABASE_URL, as for the backend tests) and a Chromium. It does not touch the Docker development app.
// Set E2E_CHROMIUM_PATH to use a Chromium that is already installed.
// E2E_NGINX=1 puts the production build behind ops/nginx.conf instead of Vite.
// E2E_BROWSER=firefox or webkit runs the specs in that browser instead (the default is Chromium).
const browser = process.env.E2E_BROWSER || 'chromium';
const BACKEND_PORT = 5055, FRONTEND_PORT = 5174;
const databaseUrl = process.env.DATABASE_URL || 'postgres://anatolearn:password@localhost:5432/anatolearn';
const jwtSecret = process.env.JWT_SECRET || 'e2e-only-secret-0123456789abcdef0123456789';
process.env.DATABASE_URL = databaseUrl;   // the spec files use the same database through the backend's pool
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');


// E2E_NGINX=1 serves the production build (run `npm run build` first) through the repository's own ops/nginx.conf instead of Vite, so
// the browser reaches the API through the same proxy rules as in production. Only the port, the web root and the upstream are
// substituted. Needs an nginx binary on the PATH.
const useNginx = process.env.E2E_NGINX === '1';
let nginxCommand = '';
if (useNginx) {
  const dir = join(tmpdir(), 'anatolearn-e2e-nginx');
  mkdirSync(dir, { recursive: true });
  const asset = join(dir, 'asset-origin.conf'), upstream = join(dir, 'upstream.conf'), site = join(dir, 'site.conf'), main = join(dir, 'nginx.conf');
  writeFileSync(asset, readFileSync('ops/nginx-asset-origin.conf'));
  writeFileSync(upstream, `set $backend http://127.0.0.1:${BACKEND_PORT};\n`);
  writeFileSync(site, readFileSync('ops/nginx.conf', 'utf8').replace('include /etc/nginx/asset-origin.conf;', `include ${asset};`).replace('include /etc/nginx/upstream.conf;', `include ${upstream};`)
    .replace('listen 8080;', `listen ${FRONTEND_PORT};`).replaceAll('/usr/share/nginx/html', resolve('dist')));
  writeFileSync(main, `daemon off;\npid ${join(dir, 'nginx.pid')};\nerror_log ${join(dir, 'error.log')};\nevents {}\nhttp {\n  include ${resolve('/etc/nginx/mime.types')};\n  access_log ${join(dir, 'access.log')};\n  client_body_temp_path ${dir}/body; proxy_temp_path ${dir}/proxy; fastcgi_temp_path ${dir}/fcgi; uwsgi_temp_path ${dir}/uwsgi; scgi_temp_path ${dir}/scgi;\n  include ${site};\n}\n`);
  nginxCommand = `nginx -c ${main}`;
}

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // A headless Firefox on a machine without a GPU has no WebGL, so the 3D viewer cannot draw. E2E_HEADED=1 runs it with a window;
    // under a virtual display (xvfb-run -a npm run test:e2e) it then gets software WebGL.
    headless: !process.env.E2E_HEADED,
    launchOptions: browser === 'chromium' && process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH }
      : {},
  },
  projects: [{ name: browser, use: { browserName: browser } }],
  webServer: [
    {
      command: 'node src/server.js',
      cwd: './backend',
      url: `http://localhost:${BACKEND_PORT}/api/programs`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(BACKEND_PORT), DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret, PUBLIC_DIR: publicDir,
        FRONTEND_ORIGINS: `http://localhost:${FRONTEND_PORT}`, DISABLE_RATE_LIMIT: 'true', MFA_REQUIRED: 'false',
        TEACHER_INVITE_CODE: 'e2e-invite', NODE_ENV: 'development',
      },
    },
    {
      command: useNginx ? nginxCommand : `npx vite --port ${FRONTEND_PORT} --strictPort`,
      url: `http://localhost:${FRONTEND_PORT}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { BACKEND_URL: `http://localhost:${BACKEND_PORT}` },
    },
  ],
});
