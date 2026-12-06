const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
delete process.env.STORAGE_DRIVER;
process.env.DISABLE_RATE_LIMIT = 'true';
const pool = require('../src/db');
const app = require('../src/server');
const storage = require('../src/storage');

test('local storage: the link route returns the API path unchanged and access rules still apply', async () => {
  assert.equal(storage.REMOTE, false);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stamp = `loc-${Date.now()}`;
  let userId, modelIds = [];
  try {
    const email = `${stamp}@example.test`;
    userId = (await pool.query("INSERT INTO users(name,email,password_hash,role,program_id) VALUES($1,$2,$3,'student',1) RETURNING id", [stamp, email, await bcrypt.hash('Maple9Window', 4)])).rows[0].id;
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Maple9Window' }) });
    const token = decodeURIComponent(login.headers.getSetCookie().find((c) => c.startsWith('anatolearn_session=')).split(';')[0].split('=').slice(1).join('='));
    for (const [name, published] of [['open', true], ['draft', false]])
      modelIds.push((await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,$3,1,1) RETURNING id', [`${stamp} ${name}`, `/models/anatomy/${stamp}-${name}.glb`, published])).rows[0].id);
    const link = async (path) => { const r = await fetch(`${base}/api/assets/link?path=${encodeURIComponent(path)}`, { headers: { Authorization: `Bearer ${token}` } }); return { status: r.status, body: await r.json() }; };
    const open = await link(`/models/anatomy/${stamp}-open.glb`);
    assert.equal(open.status, 200);
    assert.deepEqual(open.body, { url: `/models/anatomy/${stamp}-open.glb`, presigned: false, expires_at: null });
    assert.equal((await link(`/models/anatomy/${stamp}-draft.glb`)).status, 404);
  } finally {
    await pool.query('DELETE FROM models WHERE id = ANY($1)', [modelIds]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM audit_log WHERE actor_name LIKE $1', [`${stamp}%`]);
    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
});
