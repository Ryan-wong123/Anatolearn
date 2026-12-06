const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcryptjs');
delete process.env.STORAGE_DRIVER;
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const pool = require('../src/db');
const cache = require('../src/cache');
const app = require('../src/server');
const storage = require('../src/storage');

// T026 (private revalidated caching, never public) and T027 (owner lookup served from Redis, revocation at commit).
test('assets: private revalidation with validators, no shared caching, access removal is immediate', async () => {
  await cache.start();
  for (let i = 0; i < 40 && !cache.client()?.isReady; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.ok(cache.client()?.isReady, 'Redis is needed for the owner-lookup cache part of this test');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stamp = `cch-${Date.now()}`;
  const file = `/models/anatomy/${stamp}.glb`;
  const bytes = Buffer.from(Array.from({ length: 2048 }, (_, i) => i % 200));
  let userId, otherId, modelId;
  try {
    await storage.writeAsset(file, bytes);
    const mk = async (suffix, programId) => {
      const email = `${stamp}-${suffix}@example.test`;
      const id = (await pool.query("INSERT INTO users(name,email,password_hash,role,program_id) VALUES($1,$2,$3,'student',$4) RETURNING id", [`${stamp}-${suffix}`, email, await bcrypt.hash('Maple9Window', 4), programId])).rows[0].id;
      const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Maple9Window' }) });
      return { id, auth: { Authorization: `Bearer ${decodeURIComponent(login.headers.getSetCookie().find((c) => c.startsWith('anatolearn_session=')).split(';')[0].split('=').slice(1).join('='))}` } };
    };
    const student = await mk('a', 1); userId = student.id;
    const programs = (await pool.query('SELECT id FROM programs ORDER BY id')).rows.map((r) => r.id);
    const outsider = await mk('b', programs.find((id) => id !== 1) ?? 1); otherId = outsider.id;
    modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,1,$3) RETURNING id', [stamp, file, bytes.length])).rows[0].id;
    // node:http, not fetch: fetch adds Cache-Control: no-cache to conditional requests, which forces a full 200 and hides the 304.
    const get = (headers = {}, who = student) => new Promise((resolve, reject) => http.get(base + file, { headers: { ...who.auth, ...headers } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: { get: (n) => res.headers[n.toLowerCase()] ?? null }, arrayBuffer: async () => Buffer.concat(chunks) }));
    }).on('error', reject));

    await t_(async () => {
      const first = await get();
      assert.equal(first.status, 200);
      const control = first.headers.get('cache-control');
      assert.equal(control, 'private, no-cache');
      assert.ok(!/public|s-maxage|max-age/i.test(control), 'never shared-cacheable or time-cached');
      assert.ok(first.headers.get('etag'), 'ETag validator');
      assert.ok(first.headers.get('last-modified'), 'Last-Modified validator');
      assert.deepEqual(Buffer.from(await first.arrayBuffer()), bytes);
      const etag = first.headers.get('etag');
      const again = await get({ 'If-None-Match': etag });
      assert.equal(again.status, 304, 'unchanged file is not re-sent');
      assert.equal(again.headers.get('cache-control'), 'private, no-cache');
      const range = await get({ Range: 'bytes=10-19' });
      assert.equal(range.status, 206);
      assert.deepEqual(Buffer.from(await range.arrayBuffer()), bytes.subarray(10, 20));
    });

    await t_(async () => {
      assert.equal((await fetch(base + file)).status, 401, 'signed out');
      if (outsider.id !== student.id && (await pool.query('SELECT program_id FROM users WHERE id=$1', [outsider.id])).rows[0].program_id !== 1)
        assert.equal((await get({}, outsider)).status, 404, 'another programme');
    });

    await t_(async () => {
      const etag = (await get()).headers.get('etag');
      assert.equal((await get({ 'If-None-Match': etag })).status, 304);   // owner lookup now cached
      const lookups = []; const original = pool.query.bind(pool);
      pool.query = (text, ...rest) => { if (typeof text === 'string' && text.includes('FROM models WHERE file_path')) lookups.push(text); return original(text, ...rest); };
      try { assert.equal((await get({ 'If-None-Match': etag })).status, 304); } finally { pool.query = original; }
      assert.equal(lookups.length, 0, 'no ownership query on a repeat request');
      const key = (await cache.client().keys('anatolearn:v1:catalog:*')).length;
      assert.ok(key > 0, 'owner lookup is stored in Redis');
      await pool.query('UPDATE models SET is_published=false WHERE id=$1', [modelId]);
      const after = await get({ 'If-None-Match': etag });
      assert.equal(after.status, 404, 'unpublishing takes effect immediately, even for a browser holding a valid ETag');
      await pool.query('UPDATE models SET is_published=true WHERE id=$1', [modelId]);
      assert.equal((await get()).status, 200, 'republishing is visible immediately too');
    });
  } finally {
    await pool.query('DELETE FROM models WHERE id = ANY($1)', [[modelId].filter(Boolean)]);
    for (const id of [userId, otherId].filter(Boolean)) {
      await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await pool.query('DELETE FROM users WHERE id = $1', [id]);
    }
    await pool.query('DELETE FROM audit_log WHERE actor_name LIKE $1', [`${stamp}%`]);
    await storage.removeAsset(file).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    await cache.close();
    await pool.end();
  }
});
async function t_(fn) { await fn(); }
