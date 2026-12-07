const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// T035 (constitution IV, NFR-23): teaching files are read, written, listed and deleted only through src/storage.js, so the local and S3
// drivers behave the same. This test reads the source and fails when another file starts using the file system directly.
const src = path.join(__dirname, '../src');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : entry.name.endsWith('.js') ? [path.join(dir, entry.name)] : []));
const files = walk(src).map((file) => [path.relative(src, file).split(path.sep).join('/'), fs.readFileSync(file, 'utf8')]);

// Files that may use `fs`, and why. None of them stores or serves a teaching asset.
const MAY_USE_FS = {
  'storage.js': 'the adapter itself',
  'zipGuard.js': 'inspects a staged upload while it is being validated',
  'scan.js': 'streams a staged upload to the virus scanner',
  'migrate.js': 'reads the SQL migration files',
};
// Files that may turn an asset path into a local file path (local driver only).
const MAY_RESOLVE_ASSET = {
  'storage.js': 'the adapter itself',
  'modules/assets/assets.service.js': 'streams a local file for the local driver; the S3 driver returns before reaching it',
  'modules/models/models.service.js': 'sends a local download for the local driver; the S3 driver returns before reaching it',
};

test('only the storage adapter and the validation helpers use the file system', () => {
  const offenders = files.filter(([name, text]) => !MAY_USE_FS[name] && /require\(\s*['"](node:)?fs(\/promises)?['"]\s*\)|from\s+['"](node:)?fs(\/promises)?['"]/.test(text)).map(([name]) => name);
  assert.deepEqual(offenders, [], `use src/storage.js instead of fs in: ${offenders.join(', ')}`);
});

test('no other file builds local asset paths on its own', () => {
  const offenders = files.filter(([name, text]) => !MAY_RESOLVE_ASSET[name] && /\bresolveAsset\s*\(|storage\.(ROOT|UPLOAD_ROOT)\b/.test(text)).map(([name]) => name);
  assert.deepEqual(offenders, [], `route these through the adapter: ${offenders.join(', ')}`);
});

test('the allow-lists are not stale: every listed file exists and really uses what it is allowed', () => {
  const byName = Object.fromEntries(files);
  for (const name of Object.keys(MAY_USE_FS)) assert.ok(/require\(\s*['"](node:)?fs/.test(byName[name] ?? ''), `${name} no longer uses fs: remove it from MAY_USE_FS`);
  for (const name of Object.keys(MAY_RESOLVE_ASSET)) assert.ok(/resolveAsset/.test(byName[name] ?? ''), `${name} no longer calls resolveAsset: remove it from MAY_RESOLVE_ASSET`);
});

test('the adapter exposes staging and commit for uploads, and the upload middleware has no file-system code', () => {
  const storage = require('../src/storage');
  for (const name of ['stagingStorage', 'discardUpload', 'persist', 'writeAsset', 'readAsset', 'removeAsset', 'listAssets', 'statAsset', 'sendObject']) assert.equal(typeof storage[name], 'function', name);
  const uploads = Object.fromEntries(files)['middleware/uploads.js'];
  assert.equal(/\bfs\b|unlink|mkdir/.test(uploads), false, 'uploads.js must use storage.stagingStorage and storage.discardUpload');
});
