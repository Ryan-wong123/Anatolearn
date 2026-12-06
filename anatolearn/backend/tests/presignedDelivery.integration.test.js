const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const bcrypt = require('bcryptjs');
process.env.STORAGE_DRIVER = 's3';
process.env.S3_BUCKET = 'delivery-bucket';
process.env.AWS_REGION = 'eu-west-1';
process.env.AWS_ACCESS_KEY_ID = 'AKIATESTTESTTESTTEST';
process.env.AWS_SECRET_ACCESS_KEY = 'secret-for-offline-signing-only';
process.env.DISABLE_RATE_LIMIT = 'true';
const { S3Client } = require('@aws-sdk/client-s3');
// An in-memory bucket behind the SDK client: streaming and downloads read from it, so we can tell them apart from presigning.
const objectReads = [];
S3Client.prototype.send = async function send(command) {
  if (command.constructor.name === 'GetObjectCommand') { objectReads.push(command.input.Key); return { Body: Readable.from([Buffer.from('model-bytes')]), ContentLength: 11 }; }
  return {};
};
const pool = require('../src/db');
const app = require('../src/server');

test('S3 delivery: presigned links are issued only after the access checks; downloads and streaming still go through the API', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stamp = `pre-${Date.now()}`;
  const userIds = [], modelIds = [], videoIds = [], resourceIds = [];
  const call = (path, token) => fetch(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  async function account(role, label, program = 1) {
    const email = `${stamp}-${label}@example.test`;
    const id = (await pool.query('INSERT INTO users(name,email,password_hash,role,program_id) VALUES($1,$2,$3,$4,$5) RETURNING id', [`${stamp} ${label}`, email, await bcrypt.hash('Maple9Window', 4), role, program])).rows[0].id;
    userIds.push(id);
    const response = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Maple9Window' }) });
    assert.equal(response.status, 200);
    const cookie = response.headers.getSetCookie().find((c) => c.startsWith('anatolearn_session=')).split(';')[0];
    return { id, token: decodeURIComponent(cookie.split('=').slice(1).join('=')) };
  }
  const model = async (name, { published = true, program = 1, downloadable = false, owner = null } = {}) => {
    const id = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,is_downloadable,owner_id,file_size) VALUES($1,$2,$3,$4,$5,$6,11) RETURNING id',
      [`${stamp} ${name}`, `/models/anatomy/${stamp}-${name}.glb`, published, program, downloadable, owner])).rows[0].id;
    modelIds.push(id); return { id, path: `/models/anatomy/${stamp}-${name}.glb` };
  };
  try {
    const student = await account('student', 'student'), otherProgram = await account('student', 'other', 2), teacher = await account('teacher', 'teacher');
    const open = await model('open'), draft = await model('draft', { published: false, owner: teacher.id }), foreign = await model('foreign', { program: 2 });
    const downloadable = await model('dl', { downloadable: true });
    const video = (await pool.query('INSERT INTO videos(title,video_path,captions_path,thumbnail_path,is_published,program_id,file_size) VALUES($1,$2,$3,$4,true,1,1) RETURNING id',
      [`${stamp} video`, `/videos/${stamp}.mp4`, `/captions/${stamp}.vtt`, `/thumbnails/${stamp}.png`])).rows[0]; videoIds.push(video.id);
    const resource = (await pool.query("INSERT INTO resources(title,file_path,resource_type,is_published,program_id,file_size) VALUES($1,$2,'pdf',true,1,1) RETURNING id", [`${stamp} resource`, `/resources/${stamp}.pdf`])).rows[0]; resourceIds.push(resource.id);
    const link = async (path, token) => { const r = await call(`/api/assets/link?path=${encodeURIComponent(path)}`, token); return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json().catch(() => null) }; };

    await t.test('signed-out requests get no link', async () => {
      assert.equal((await link(open.path)).status, 401);
    });
    await t.test('a readable model gets a 120 s link for exactly that object, never cached', async () => {
      const result = await link(open.path, student.token);
      assert.equal(result.status, 200);
      assert.equal(result.cache, 'no-store');
      assert.equal(result.body.presigned, true);
      const url = new URL(result.body.url);
      assert.ok(url.hostname.startsWith('delivery-bucket.s3.'));
      assert.equal(url.pathname, open.path);
      assert.equal(url.searchParams.get('X-Amz-Expires'), '120');
      assert.ok(Date.parse(result.body.expires_at) > Date.now());
    });
    await t.test('video gets 900 s and captions 120 s', async () => {
      assert.equal(new URL((await link(`/videos/${stamp}.mp4`, student.token)).body.url).searchParams.get('X-Amz-Expires'), '900');
      assert.equal(new URL((await link(`/captions/${stamp}.vtt`, student.token)).body.url).searchParams.get('X-Amz-Expires'), '120');
    });
    await t.test('unpublished and other-programme content is refused exactly like a missing file', async () => {
      assert.equal((await link(draft.path, student.token)).status, 404);
      assert.equal((await link(foreign.path, student.token)).status, 404);
      assert.deepEqual((await link(draft.path, student.token)).body, (await link('/models/anatomy/nothing.glb', student.token)).body, 'no hint that the file exists');
    });
    await t.test('programme and draft rules', async () => {
      assert.equal((await link(open.path, otherProgram.token)).status, 404, 'a programme 2 student cannot get a programme 1 model');
      assert.equal((await link(foreign.path, otherProgram.token)).status, 200);
      assert.equal((await link(draft.path, teacher.token)).status, 200, 'the owning teacher can preview a draft');
      assert.equal((await link('/models/anatomy/nothing.glb', student.token)).status, 404);
    });
    await t.test('malformed paths are rejected before any lookup', async () => {
      for (const bad of ['', 'models/a.glb', '/models/../etc/passwd', '/models\\a.glb', '/' + 'a'.repeat(600)])
        assert.equal((await link(bad, student.token)).status, 400, bad.slice(0, 30));
      assert.equal((await call('/api/assets/link', student.token)).status, 400);
    });
    await t.test('thumbnails and materials are not presigned: the API path is returned and still streams', async () => {
      const thumb = await link(`/thumbnails/${stamp}.png`, student.token);
      assert.equal(thumb.status, 200); assert.equal(thumb.body.presigned, false); assert.equal(thumb.body.url, `/thumbnails/${stamp}.png`);
      const pdf = await link(`/resources/${stamp}.pdf`, student.token);
      assert.equal(pdf.body.presigned, false); assert.equal(pdf.body.url, `/resources/${stamp}.pdf`);
    });
    await t.test('streaming through the API still enforces the checks and reads from the bucket', async () => {
      objectReads.length = 0;
      const ok = await call(open.path, student.token);
      assert.equal(ok.status, 200); assert.equal(await ok.text(), 'model-bytes');
      assert.equal(objectReads.length, 1);
      assert.equal((await call(draft.path, student.token)).status, 404);
      assert.equal((await call(open.path)).status, 401);
      assert.equal(objectReads.length, 1, 'refused requests never reach the bucket');
    });
    await t.test('downloads stay API-streamed, permission-checked and recorded on every request', async () => {
      assert.equal((await call(`/api/models/${open.id}/download`, student.token)).status, 403, 'not marked downloadable');
      const count = async () => Number((await pool.query('SELECT count(*) FROM downloads WHERE model_id = $1', [downloadable.id])).rows[0].count);
      assert.equal(await count(), 0);
      objectReads.length = 0;
      const first = await call(`/api/models/${downloadable.id}/download`, student.token);
      assert.equal(first.status, 200);
      assert.match(first.headers.get('content-disposition'), /^attachment;/);
      assert.equal(await first.text(), 'model-bytes');
      assert.equal(objectReads.length, 1);
      await call(`/api/models/${downloadable.id}/download`, student.token);
      assert.equal(await count(), 2, 'one record per request');
    });
  } finally {
    await pool.query('DELETE FROM downloads WHERE model_id = ANY($1)', [modelIds]);
    await pool.query('DELETE FROM models WHERE id = ANY($1)', [modelIds]);
    await pool.query('DELETE FROM videos WHERE id = ANY($1)', [videoIds]);
    await pool.query('DELETE FROM resources WHERE id = ANY($1)', [resourceIds]);
    await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1)', [userIds]);
    await pool.query('DELETE FROM audit_log WHERE actor_name LIKE $1', [`${stamp}%`]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
});
