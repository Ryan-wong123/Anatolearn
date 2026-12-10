const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { harness, pool } = require('./helpers/apiHarness');
const storage = require('../src/storage');

// T045 (FR-CS-3, FR-51, NFR-23): an upload with S3 storage is scanned by ClamAV before it is stored. A clean file is stored in the bucket;
// an infected one is refused with 400 and reaches neither the bucket nor the staging folder; with CLAMAV_REQUIRED=true an unreachable
// scanner refuses the upload (503) and, without it, the upload goes through (the documented fail-open default).
// Needs STORAGE_DRIVER=s3 with an S3-compatible server (see s3.minio.integration.test.js) and CLAMAV_HOST pointing at a running clamd
// whose signatures flag the string EICAR-STANDARD-ANTIVIRUS-TEST-FILE (the official database does; a local .ndb signature also works).
const skip = storage.REMOTE && process.env.CLAMAV_HOST ? false : 'needs STORAGE_DRIVER=s3 and CLAMAV_HOST';
const stamp = `clam-${Date.now()}`;
let h; const created = []; const stored = new Set();
const pdf = (extra = '') => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n% ${extra}\ntrailer<<>>\n%%EOF\n`);
const EICAR = 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE';
const staged = async () => {
  const found = [];
  const walk = async (dir) => { for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) { const full = path.join(dir, entry.name); if (entry.isDirectory()) await walk(full); else found.push(full); } };
  await walk(storage.UPLOAD_ROOT);
  return found.sort();
};
async function upload(name, bytes) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ title: `${stamp} ${name}`, resource_type: 'pdf', program_id: '1' })) form.append(key, value);
  form.append('file', new Blob([bytes]), `${name}.pdf`);
  const res = await fetch(h.base + '/api/resources/upload', { method: 'POST', headers: h.users.teacher.auth, body: form });
  let body = null; try { body = await res.json(); } catch { /* no body */ }
  return { status: res.status, body };
}
const remember = (res) => { if (res.status === 201) { created.push(res.body.id); stored.add(res.body.file_path); } };
const bucketCount = async () => (await storage.listAssets('resources')).length;
after(async () => {
  for (const id of created) await pool.query('DELETE FROM resources WHERE id = $1', [id]);
  for (const file of stored) await storage.removeAsset(file).catch(() => {});
  await h?.stop(); await pool.end();
});

test('the scanner answers and flags the test string, so the tests below mean something', { skip }, async () => {
  const { scanFile } = require('../src/scan');
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'clam-'));
  const clean = path.join(dir, 'clean.txt'), bad = path.join(dir, 'bad.txt');
  await fs.writeFile(clean, 'hello'); await fs.writeFile(bad, `x ${EICAR} y`);
  assert.deepEqual(await scanFile(clean), { clean: true });
  assert.equal((await scanFile(bad)).infected, true);
  await fs.rm(dir, { recursive: true });
});

test('a clean upload is scanned and stored in the bucket', { skip }, async () => {
  h = await harness(stamp, [['teacher', 'teacher']]);
  const before = await staged();
  const res = await upload('clean', pdf());
  remember(res);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.ok((await storage.statAsset(res.body.file_path)) > 0, 'the file is in the bucket');
  assert.deepEqual(await staged(), before, 'nothing left in staging');
});

test('an infected upload is refused with 400 and is stored nowhere', { skip }, async () => {
  const objects = await bucketCount(), before = await staged();
  const rows = (await pool.query('SELECT count(*)::int AS n FROM resources WHERE title LIKE $1', [`${stamp}%`])).rows[0].n;
  const res = await upload('infected', pdf(EICAR));
  remember(res);
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.match(res.body.message, /virus scanner/i);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await bucketCount(), objects, 'no object was added to the bucket');
  assert.deepEqual(await staged(), before, 'the staged copy was removed');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM resources WHERE title LIKE $1', [`${stamp}%`])).rows[0].n, rows, 'no database row');
});

test('scanner unreachable: refused with 503 when required, accepted otherwise', { skip }, async () => {
  const saved = { port: process.env.CLAMAV_PORT, required: process.env.CLAMAV_REQUIRED };
  try {
    process.env.CLAMAV_PORT = '1';   // nothing listens here
    process.env.CLAMAV_REQUIRED = 'true';
    const objects = await bucketCount();
    const refused = await upload('required', pdf());
    remember(refused);
    assert.equal(refused.status, 503, JSON.stringify(refused.body));
    assert.equal(await bucketCount(), objects, 'nothing stored while the scanner is down and required');
    process.env.CLAMAV_REQUIRED = 'false';
    const open = await upload('failopen', pdf());
    remember(open);
    assert.equal(open.status, 201, JSON.stringify(open.body));
  } finally {
    if (saved.port === undefined) delete process.env.CLAMAV_PORT; else process.env.CLAMAV_PORT = saved.port;
    if (saved.required === undefined) delete process.env.CLAMAV_REQUIRED; else process.env.CLAMAV_REQUIRED = saved.required;
  }
});
