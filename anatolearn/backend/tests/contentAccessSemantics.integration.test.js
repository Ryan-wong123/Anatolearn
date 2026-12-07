const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');

// T052: the behaviour the spec's 2026-12-07 clarifications describe. The download flag governs the download endpoint only;
// administrators have no programme, so programme-assigned content answers 404 while published shared content passes the read rule.
const stamp = `cas-${Date.now()}`;
let h; const ids = {};
before(async () => {
  h = await harness(stamp, [['student', 'student'], ['admin', 'admin']]);
  for (const [key, programme] of [['programme', 1], ['shared', null]]) {
    ids[key] = (await pool.query("INSERT INTO models(title,file_path,is_published,program_id,is_downloadable) VALUES($1,'/models/none.glb',true,$2,false) RETURNING id", [`${stamp}-${key}`, programme])).rows[0].id;
  }
});
after(async () => { await pool.query('DELETE FROM models WHERE title LIKE $1', [`${stamp}-%`]); await h?.stop(); await pool.end(); });

test('a non-downloadable model can be opened by a student but its download is refused', async () => {
  const detail = await h.call(h.users.student, 'GET', `/api/models/${ids.programme}`);
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).is_downloadable, false);
  assert.equal((await h.call(h.users.student, 'GET', `/api/models/${ids.programme}/download`)).status, 403);
});

test('an administrator gets 404 for programme-assigned content and can read published shared content', async () => {
  assert.equal((await h.call(h.users.admin, 'GET', `/api/models/${ids.programme}`)).status, 404);
  assert.equal((await h.call(h.users.admin, 'GET', `/api/models/${ids.shared}`)).status, 200);
  assert.equal((await h.call(h.users.admin, 'GET', `/api/models/${ids.shared}/download`)).status, 403, 'the download flag still applies to an administrator');
});

test('an administrator cannot change content', async () => {
  assert.ok([403, 404].includes((await h.call(h.users.admin, 'PATCH', `/api/models/${ids.shared}/download-permission`, { is_downloadable: true })).status));
  assert.equal((await pool.query('SELECT is_downloadable FROM models WHERE id=$1', [ids.shared])).rows[0].is_downloadable, false);
});
