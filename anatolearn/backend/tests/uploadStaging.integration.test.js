const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { harness, pool } = require('./helpers/apiHarness');
const { makeGlb } = require('./helpers/makeGlb');
const storage = require('../src/storage');

// T035 (constitution IV, NFR-23): with S3 storage an upload is staged in a temp folder, validated, copied to S3 and the staged file
// removed, whether the request succeeds or fails. Nothing may be left in the staging folder, and nothing is kept on local disk.
// Needs STORAGE_DRIVER=s3 and an S3-compatible server (see s3.minio.integration.test.js); skipped with the local driver, where the
// staging folder is the final folder.
const skip = storage.REMOTE ? false : 'STORAGE_DRIVER is not s3';
const stamp = `ust-${Date.now()}`;
let h; const created = []; const stored = new Set();
const staged = async () => {
  const found = [];
  const walk = async (dir) => { for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) { const full = path.join(dir, entry.name); if (entry.isDirectory()) await walk(full); else found.push(full); } };
  await walk(storage.UPLOAD_ROOT);
  return found.sort();
};
async function upload(route, field, name, bytes, fields = { title: `${stamp} ${name}`, program_id: '1' }) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (bytes) form.append(field, new Blob([bytes]), name);
  const res = await fetch(h.base + route, { method: 'POST', headers: h.users.teacher.auth, body: form });
  let body = null; try { body = await res.json(); } catch { /* no body */ }
  return { status: res.status, body };
}
after(async () => {
  for (const [table, id] of created) await pool.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
  for (const file of stored) await storage.removeAsset(file).catch(() => {});
  await h?.stop(); await pool.end();
});

test('accepted uploads are copied to S3 and leave nothing in the staging folder', { skip }, async () => {
  h = await harness(stamp, [['teacher', 'teacher']]);
  const before = await staged();
  const model = await upload('/api/models/upload', 'model', 'a.glb', await makeGlb(10));
  assert.equal(model.status, 201, JSON.stringify(model.body)); created.push(['models', model.body.id]); stored.add(model.body.file_path);
  const resource = await upload('/api/resources/upload', 'file', 'a.pdf', Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'), { title: `${stamp} pdf`, resource_type: 'pdf', program_id: '1' });
  assert.equal(resource.status, 201, JSON.stringify(resource.body)); created.push(['resources', resource.body.id]); stored.add(resource.body.file_path);
  assert.ok((await storage.statAsset(model.body.file_path)) > 0, 'the model is in S3');
  assert.ok((await storage.statAsset(resource.body.file_path)) > 0, 'the resource is in S3');
  assert.deepEqual(await staged(), before, 'no staged file left after accepted uploads');
  for (const file of [model.body.file_path, resource.body.file_path])
    await assert.rejects(fs.stat(path.join(storage.ROOT, file)), 'the asset is not kept on local disk');
});

test('refused and failed uploads leave nothing in the staging folder either', { skip }, async () => {
  const before = await staged();
  const bad = await upload('/api/models/upload', 'model', 'bad.glb', Buffer.from('not a glb at all'));       // refused by validation after staging
  assert.equal(bad.status, 400);
  const noTitle = await upload('/api/models/upload', 'model', 'notitle.glb', await makeGlb(10), { program_id: '1' });   // fails after staging
  assert.ok(noTitle.status >= 400, `no title: ${noTitle.status}`);
  const wrongType = await upload('/api/models/upload', 'model', 'a.exe', Buffer.from('MZ'));              // refused before anything is written
  assert.equal(wrongType.status, 400);
  const badResource = await upload('/api/resources/upload', 'file', 'fake.pdf', Buffer.from('this is not a pdf'), { title: `${stamp} fake`, resource_type: 'pdf', program_id: '1' });
  assert.equal(badResource.status, 400);
  await new Promise((resolve) => setTimeout(resolve, 300));   // the failed-request cleanup runs when the response has finished
  assert.deepEqual(await staged(), before, 'no staged file left');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM models WHERE title LIKE $1', [`${stamp}%`])).rows[0].n, 1, 'only the accepted model has a row');
});
