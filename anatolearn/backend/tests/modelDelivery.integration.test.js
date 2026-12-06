const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
process.env.DISABLE_RATE_LIMIT = 'true';
const pool = require('../src/db');
const app = require('../src/server');
const storage = require('../src/storage');
const quota = require('../src/quota');
const cleanup = require('../src/assetCleanup');
const delivery = require('../src/modules/models/models.delivery');
const { makeGlb } = require('./helpers/makeGlb');

// T028: upload keeps the original for downloads and builds a smaller viewing copy that is access-controlled, quota-counted,
// deleted with the model and never mistaken for an orphan.
test('delivery copy: built after upload, original kept, access/quota/cleanup aware', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stamp = `dlv-${Date.now()}`;
  const userIds = []; let modelId, copyPath;
  try {
    const mk = async (suffix, role) => {
      const email = `${stamp}-${suffix}@example.test`;
      const id = (await pool.query("INSERT INTO users(name,email,password_hash,role,program_id) VALUES($1,$2,$3,$4,1) RETURNING id", [`${stamp}-${suffix}`, email, await bcrypt.hash('Maple9Window', 4), role])).rows[0].id;
      userIds.push(id);
      const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Maple9Window' }) });
      return { id, auth: { Authorization: `Bearer ${decodeURIComponent(login.headers.getSetCookie().find((c) => c.startsWith('anatolearn_session=')).split(';')[0].split('=').slice(1).join('='))}` } };
    };
    const teacher = await mk('t', 'teacher'), student = await mk('s', 'student');
    const original = await makeGlb(160);
    const form = new FormData(); form.append('title', `${stamp} model`); form.append('program_id', '1');
    form.append('model', new Blob([original]), 'sphere.glb');
    const upload = await fetch(base + '/api/models/upload', { method: 'POST', headers: teacher.auth, body: form });
    assert.equal(upload.status, 201);
    const created = await upload.json(); modelId = created.id;
    assert.equal(Number(created.file_size), original.length, 'file_size is still the original');
    await delivery.idle();

    const row = (await pool.query('SELECT * FROM models WHERE id = $1', [modelId])).rows[0];
    copyPath = row.delivery_path;
    assert.match(copyPath, /\.delivery\.glb$/);
    assert.equal(row.delivery_format, 'glb-meshopt');
    assert.equal(Number(row.file_size), original.length);
    assert.ok(Number(row.delivery_size) > 0 && Number(row.delivery_size) < original.length * 0.5, 'both sizes recorded, copy much smaller');
    assert.equal(await storage.statAsset(copyPath), Number(row.delivery_size), 'the stored copy has the recorded size');
    assert.deepEqual(await storage.readAsset(row.file_path), original, 'the original is stored unchanged');

    // Access: the copy follows the model's rules (drafts hidden, published readable).
    const asStudent = (assetPath) => fetch(base + assetPath, { headers: student.auth });
    assert.equal((await asStudent(copyPath)).status, 404, 'draft model: copy is not readable by a student');
    assert.equal((await fetch(base + copyPath, { headers: teacher.auth })).status, 200);
    await pool.query('UPDATE models SET is_published = true, is_downloadable = true WHERE id = $1', [modelId]);
    const viewed = await asStudent(copyPath);
    assert.equal(viewed.status, 200);
    assert.equal(Buffer.from(await viewed.arrayBuffer()).length, Number(row.delivery_size));
    assert.equal((await fetch(base + '/models/anatomy/not-a-copy.delivery.glb', { headers: student.auth })).status, 404);

    // Downloads still return the original bytes.
    const download = await fetch(`${base}/api/models/${modelId}/download`, { headers: student.auth });
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), original, 'download is the original, not the compressed copy');

    // Quota counts both files.
    assert.equal((await quota.usage(teacher.id)).mine, original.length + Number(row.delivery_size));

    // Not an orphan, even when old.
    const later = await cleanup.findOrphans({ minAgeHours: 24, now: Date.now() + 72 * 3600 * 1000 });
    assert.ok(!later.orphans.some((file) => file.path === copyPath || file.path === row.file_path), 'copy and original are referenced');

    // Deleting the model removes both files.
    const del = await fetch(`${base}/api/models/${modelId}`, { method: 'DELETE', headers: teacher.auth });
    assert.equal(del.status, 200);
    assert.equal(await storage.statAsset(copyPath), null, 'copy removed');
    assert.equal(await storage.statAsset(row.file_path), null, 'original removed');
    modelId = null;
  } finally {
    if (modelId) await pool.query('DELETE FROM models WHERE id = $1', [modelId]);
    if (copyPath) await storage.removeAsset(copyPath).catch(() => {});
    for (const id of userIds) { await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]); await pool.query('DELETE FROM downloads WHERE downloaded_by = $1', [id]); await pool.query('DELETE FROM users WHERE id = $1', [id]); }
    await pool.query('DELETE FROM audit_log WHERE actor_name LIKE $1', [`${stamp}%`]);
    await new Promise((resolve) => server.close(resolve));
  }
});
after(() => pool.end());

test('other formats get no delivery copy and upload still succeeds', async () => {
  const server = require('../src/server').listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stamp = `dlv2-${Date.now()}`;
  let userId, modelId;
  try {
    const email = `${stamp}@example.test`;
    userId = (await pool.query("INSERT INTO users(name,email,password_hash,role,program_id) VALUES($1,$2,$3,'teacher',1) RETURNING id", [stamp, email, await bcrypt.hash('Maple9Window', 4)])).rows[0].id;
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Maple9Window' }) });
    const auth = { Authorization: `Bearer ${decodeURIComponent(login.headers.getSetCookie().find((c) => c.startsWith('anatolearn_session=')).split(';')[0].split('=').slice(1).join('='))}` };
    const form = new FormData(); form.append('title', stamp); form.append('program_id', '1');
    form.append('model', new Blob(['v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n']), 'a.obj');
    const res = await fetch(base + '/api/models/upload', { method: 'POST', headers: auth, body: form });
    assert.equal(res.status, 201);
    modelId = (await res.json()).id;
    await delivery.idle();
    const row = (await pool.query('SELECT delivery_path, delivery_size FROM models WHERE id = $1', [modelId])).rows[0];
    assert.equal(row.delivery_path, null); assert.equal(Number(row.delivery_size), 0);
    await fetch(`${base}/api/models/${modelId}`, { method: 'DELETE', headers: auth });
  } finally {
    await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]); await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    await pool.query('DELETE FROM audit_log WHERE actor_name LIKE $1', [`${stamp}%`]);
    await new Promise((resolve) => server.close(resolve));
  }
});
