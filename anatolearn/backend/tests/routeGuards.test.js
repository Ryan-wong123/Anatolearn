const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = require('../src/app');
const { inventory, contractRoutes } = require('./helpers/routeInventory');

// T009: no API route can be added without login. Reads the real router, then compares it with the route contract.
const contractFile = path.join(__dirname, '..', '..', '..', 'specs', '001-anatolearn-platform', 'contracts', 'api-routes.md');
const { gate, routes } = inventory(app);
const contract = contractRoutes(fs.readFileSync(contractFile, 'utf8'));

test('the router has a global login gate and a sensible number of routes', () => {
  assert.ok(gate > 0, 'a global authenticate layer exists');
  assert.ok(routes.length >= 100, `found ${routes.length} routes`);
});

test('only the documented public routes are reachable without login', () => {
  const open = routes.filter((route) => !route.behindGate).map((route) => route.key).sort();
  const documented = contract.filter((route) => route.isPublic).map((route) => route.key).sort();
  assert.deepEqual(documented, ['GET /api/health', 'GET /api/programs', 'POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/auth/mfa/passkey/options',
    'POST /api/auth/mfa/passkey/verify', 'POST /api/auth/mfa/verify', 'POST /api/auth/register'], 'the contract lists exactly the intended public routes');
  assert.deepEqual(open, documented, 'routes registered before the login gate are exactly the documented public ones');
});

test('every other route is behind the gate and names authenticate itself', () => {
  const publicKeys = new Set(contract.filter((route) => route.isPublic).map((route) => route.key));
  const missing = routes.filter((route) => !publicKeys.has(route.key) && !(route.behindGate && route.handlers.includes('authenticate'))).map((route) => route.key);
  assert.deepEqual(missing, [], `routes without authenticate: ${missing.join(', ')}`);
});

test('the route contract matches the code: same routes, same role guards', () => {
  const actual = new Map(routes.map((route) => [route.key, route]));
  const documented = new Map(contract.map((route) => [route.key, route]));
  const notDocumented = [...actual.keys()].filter((key) => !documented.has(key));
  const notImplemented = [...documented.keys()].filter((key) => !actual.has(key));
  assert.deepEqual(notDocumented, [], `routes missing from contracts/api-routes.md: ${notDocumented.join(', ')}`);
  assert.deepEqual(notImplemented, [], `contract routes that do not exist: ${notImplemented.join(', ')}`);
  const differing = [...documented.values()].filter((row) => !row.isPublic && row.guards.join() !== actual.get(row.key).guards.join()).map((row) => `${row.key}: contract [${row.guards}] code [${actual.get(row.key).guards}]`);
  assert.deepEqual(differing, [], `guard differences: ${differing.join('; ')}`);
});
