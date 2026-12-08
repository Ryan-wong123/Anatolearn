import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';

// The specs create their own accounts straight in the database (the backend's own pool and hashing), so no seeded data is needed.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
export const pool = backend('./src/db.js');
export const mfa = backend('./src/mfa.js');
const bcrypt = backend('bcryptjs');

export const PASSWORD = 'Maple9Window';
export const newStamp = (prefix) => `${prefix}${Date.now().toString(36)}`;

export async function createUser(stamp, role, label) {
  const email = `${stamp}-${label}@example.test`.toLowerCase();
  const name = `${label} ${stamp}`;
  const id = (await pool.query('INSERT INTO users(name,email,password_hash,role,program_id) VALUES($1,$2,$3,$4,1) RETURNING id',
    [name, email, await bcrypt.hash(PASSWORD, 4), role])).rows[0].id;
  return { id, email, name };
}

export async function cleanup(stamp) {
  await pool.query('DELETE FROM audit_log WHERE actor_name LIKE $1', [`%${stamp}`]);
  await pool.query('DELETE FROM models WHERE title LIKE $1', [`%${stamp}`]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${stamp}-%`]);
}

export async function signIn(page, user, landing = /\/(dashboard|library|admin\/users|profile)$/) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(landing);
}

export async function signOutLocally(page) {
  await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }));
  await page.context().clearCookies();
  await page.evaluate(() => sessionStorage.clear());
}

// Opens a page once the current one has finished loading. WebKit reports requests that a navigation cancels (lazy route chunks,
// API calls) as console errors, so navigating while a page is still loading would show errors that are not the app's.
// A full page load cancels whatever the old page still has in flight. WebKit reports a cancelled fetch as the page error
// "Fetch API cannot load <url> due to access control checks" (Chromium says nothing), and `networkidle` is not enough to avoid it: it
// is already satisfied when a client-side route change has only just started and has not yet sent its requests. So `go` waits until the
// page has had no request in flight for a short quiet window before it navigates (T051).
const inFlight = new WeakMap();
function trackRequests(page) {
  if (inFlight.has(page)) return inFlight.get(page);
  const pending = new Set(), done = (request) => pending.delete(request);
  page.on('request', (request) => { if (!['media', 'websocket', 'eventsource'].includes(request.resourceType())) pending.add(request); });
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  inFlight.set(page, pending);
  return pending;
}
export async function quiet(page, windowMs = 250, timeoutMs = 10_000) {
  const pending = trackRequests(page), deadline = Date.now() + timeoutMs;
  let calmSince = pending.size === 0 ? Date.now() : null;
  while (Date.now() < deadline) {
    if (pending.size === 0) { calmSince ??= Date.now(); if (Date.now() - calmSince >= windowMs) return; } else calmSince = null;
    await page.waitForTimeout(25);
  }
}
export async function go(page, path) {
  trackRequests(page);
  await page.waitForLoadState('networkidle');
  await quiet(page);
  await page.goto(path);
}
