const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// T037: docs/Architecture.md names the dependency versions, feature modules and migration count; this fails when they drift from
// the manifests and the source, so the document is corrected in the same change.
const root = path.join(__dirname, '../../..');
const doc = fs.readFileSync(path.join(root, 'docs/Architecture.md'), 'utf8');
const stack = doc.slice(doc.indexOf('## 2. Stack and runtime'), doc.indexOf('## 3. Source responsibilities'));
const frontend = require('../../package.json'), backend = require('../package.json');
const declared = { ...frontend.dependencies, ...frontend.devDependencies, ...backend.dependencies, ...backend.devDependencies };

test('every package version named in the stack table matches a manifest', () => {
  // A version range is a word like ^1.2.3 or ~1.2.3; the word before it is the package.
  const words = stack.split(/\s+/).map((word) => word.replace(/[,;.)]+$/, ''));
  const named = [];
  words.forEach((word, index) => { if (index > 0 && /^[\^~]\d+\.\d+\.\d+$/.test(word)) named.push([words[index - 1].toLowerCase(), word]); });
  assert.ok(named.length >= 25, `expected the stack table to name at least 25 versions, found ${named.length}`);
  const wrong = named.filter(([name, range]) => declared[name] !== undefined && declared[name] !== range).map(([name, range]) => `${name}: doc ${range}, manifest ${declared[name]}`);
  assert.deepEqual(wrong, []);
  const unknown = named.filter(([name]) => declared[name] === undefined).map(([name]) => name);
  assert.deepEqual(unknown, [], 'named in the doc but in no manifest');
});

test('the main runtime dependencies are all described in the stack table', () => {
  const skip = new Set(['@types/node']);
  const missing = Object.keys({ ...frontend.dependencies, ...backend.dependencies }).filter((name) => !skip.has(name) && !stack.includes(name));
  assert.deepEqual(missing, [], `add to the stack table in docs/Architecture.md: ${missing.join(', ')}`);
});

test('the module list, migration count, route counts and TypeScript statement are current', () => {
  const modules = fs.readdirSync(path.join(__dirname, '../src/modules'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const overview = doc.slice(doc.indexOf('Feature modules ('), doc.indexOf('Feature modules (') + 600);
  assert.ok(overview.includes(`(${modules.length} directories`), `the doc should say ${modules.length} modules`);
  for (const name of modules) assert.ok(overview.includes(name), `module ${name} missing from the overview`);
  const migrations = fs.readdirSync(path.join(__dirname, '../sql')).filter((f) => /^\d+_.+\.sql$/.test(f));
  const highest = Math.max(...migrations.map((f) => Number(f.slice(0, 3))));
  const top = String(highest).padStart(3, '0');
  assert.ok(doc.includes(`${migrations.length} migration files in \`backend/sql\` (numbers 001 to ${top}`), 'migration count and range');
  assert.ok(doc.includes(`backend/sql/001..${top}`));
  process.env.DISABLE_RATE_LIMIT = 'true';
  const { inventory } = require('./helpers/routeInventory');
  const routes = inventory(require('../src/app')).routes;
  assert.ok(doc.includes(`${routes.length} routes registered on the Express app, ${routes.filter((r) => !r.behindGate).length} of them public`), 'route counts');
  for (const file of ['tsconfig.app.json', 'tsconfig.node.json']) assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'anatolearn', file), 'utf8').replace(/\/\*.*?\*\//g, '')).compilerOptions.strict, true, `${file} strict`);
  assert.equal(/strict mode is not enabled/i.test(doc), false);
});
