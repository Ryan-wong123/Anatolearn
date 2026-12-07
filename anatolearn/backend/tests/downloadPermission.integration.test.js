const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');
const storage = require('../src/storage');

// T016 (FR-19, FR-20, FR-46, NFR-16, SC-005): a model is delivered by the download endpoint only when it is readable by the
// caller AND marked downloadable. The flag is per model, defaults to off, and only the owning teacher can change it.
const stamp = `dlp-${Date.now()}`;
const bytes = Buffer.from(Array.from({ length: 512 }, (_, i) => (i * 7) % 256));
let h, model, file;
const downloads = async () => (await pool.query('SELECT count(*)::int AS n FROM downloads WHERE model_id = $1', [model])).rows[0].n;
const download = (user) => h.call(user, 'GET', `/api/models/${model}/download`);
after(async () => {
  if (model) { await pool.query('DELETE FROM downloads WHERE model_id = $1', [model]); await pool.query('DELETE FROM models WHERE id = $1', [model]); }
  if (file) await storage.removeAsset(file).catch(() => {});
  await h?.stop(); await pool.end();
});

test('a new model is not downloadable: every role is refused and nothing is recorded', async () => {
  h = await harness(stamp, [['student', 'student'], ['teacher', 'owner'], ['teacher', 'other'], ['admin', 'admin']]);
  file = `/models/anatomy/${stamp}.glb`;
  await storage.writeAsset(file, bytes);
  model = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size,owner_id) VALUES($1,$2,true,1,$3,$4) RETURNING id', [stamp, file, bytes.length, h.users.owner.id])).rows[0].id;
  assert.equal((await pool.query('SELECT is_downloadable FROM models WHERE id = $1', [model])).rows[0].is_downloadable, false, 'defaults to off');
  for (const who of ['student', 'owner', 'other', 'admin']) {
    const res = await download(h.users[who]);
    // An administrator has no programme, so the content layer already hides the model from them (404): still a refusal.
    if (who === 'admin') { assert.ok([403, 404].includes(res.status), 'admin must be refused'); await res.arrayBuffer(); continue; }
    assert.equal(res.status, 403, `${who} must be refused`);
    assert.match((await res.json()).message, /not available for download/);
  }
  assert.equal((await download(null)).status, 401, 'signed out');
  assert.equal(await downloads(), 0, 'refused requests are not logged as downloads');
});

test('only the owning teacher can turn the permission on, and then readers get the original file and a download record', async () => {
  const flip = (user, value) => h.call(user, 'PATCH', `/api/models/${model}/download-permission`, { is_downloadable: value });
  for (const who of ['student', 'other', 'admin']) assert.ok([403, 404].includes((await flip(h.users[who], true)).status), `${who} cannot change the flag`);
  assert.equal((await pool.query('SELECT is_downloadable FROM models WHERE id = $1', [model])).rows[0].is_downloadable, false, 'still off');
  assert.equal((await flip(h.users.owner, 'yes')).status, 400, 'must be a real boolean');
  assert.equal((await flip(h.users.owner, true)).status, 200);

  for (const who of ['student', 'owner', 'other']) {
    const res = await download(h.users[who]);
    assert.equal(res.status, 200, `${who} can download once enabled`);
    assert.match(res.headers.get('content-disposition') || '', /attachment/);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes, 'the original bytes');
  }
  assert.equal(await downloads(), 3, 'each delivery is recorded');
});

test('enabling the flag never overrides visibility, and turning it off refuses again', async () => {
  await pool.query('UPDATE models SET is_published = false WHERE id = $1', [model]);
  assert.ok([403, 404].includes((await download(h.users.student)).status), 'an unpublished model is not delivered to a student even with the flag on');
  await pool.query('UPDATE models SET is_published = true, program_id = 2 WHERE id = $1', [model]);
  assert.ok([403, 404].includes((await download(h.users.student)).status), "another programme's model is not delivered");
  await pool.query('UPDATE models SET program_id = 1 WHERE id = $1', [model]);
  assert.equal((await download(h.users.student)).status, 200, 'back in programme and published');
  assert.equal((await h.call(h.users.owner, 'PATCH', `/api/models/${model}/download-permission`, { is_downloadable: false })).status, 200);
  for (const who of ['student', 'owner', 'other']) assert.equal((await download(h.users[who])).status, 403, `${who} refused after disabling`);
  assert.ok([403, 404].includes((await download(h.users.admin)).status), 'admin refused after disabling');
});
