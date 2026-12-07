const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');
const storage = require('../src/storage');

// T011 (FR-AC-1, NFR-16): without a valid session no stored file can be fetched, whichever way it is asked for. Files that
// exist and are published are used on purpose, so a refusal is the login check and not a missing file.
const stamp = `sog-${Date.now()}`;
const secret = Buffer.from(`secret-bytes-${stamp}`);
let h; const written = []; const rows = {};
const paths = {
  model: `/models/anatomy/${stamp}.glb`, thumbnail: `/thumbnails/${stamp}.png`, video: `/videos/${stamp}.mp4`,
  caption: `/captions/${stamp}.vtt`, resource: `/resources/${stamp}.pdf`,
};
after(async () => {
  for (const id of [rows.model].filter(Boolean)) await pool.query('DELETE FROM models WHERE id = $1', [id]);
  if (rows.video) await pool.query('DELETE FROM videos WHERE id = $1', [rows.video]);
  if (rows.resource) await pool.query('DELETE FROM resources WHERE id = $1', [rows.resource]);
  for (const file of written) await storage.removeAsset(file).catch(() => {});
  await h?.stop(); await pool.end();
});

const fetchRaw = (url, options = {}) => fetch(h.base + url, options).then(async (res) => ({ status: res.status, body: Buffer.from(await res.arrayBuffer()) }));

test('signed out, every file route, the link route and common tricks are refused and no bytes leak', async () => {
  h = await harness(stamp, ['student']);
  for (const file of Object.values(paths)) { await storage.writeAsset(file, secret); written.push(file); }
  rows.model = (await pool.query('INSERT INTO models(title,file_path,thumbnail_path,is_published,program_id) VALUES($1,$2,$3,true,1) RETURNING id', [stamp, paths.model, paths.thumbnail])).rows[0].id;
  rows.video = (await pool.query('INSERT INTO videos(title,video_path,captions_path,is_published,program_id) VALUES($1,$2,$3,true,1) RETURNING id', [stamp, paths.video, paths.caption])).rows[0].id;
  rows.resource = (await pool.query("INSERT INTO resources(title,resource_type,file_path,is_published,program_id) VALUES($1,'pdf',$2,true,1) RETURNING id", [stamp, paths.resource])).rows[0].id;

  // Control: a signed-in student in the programme really can read them, so the refusals below are about the session.
  for (const file of Object.values(paths)) {
    const res = await fetchRaw(file, { headers: h.users.student.auth });
    assert.equal(res.status, 200, `control: signed-in student reads ${file}`);
    assert.deepEqual(res.body, secret);
  }

  const urls = [...Object.values(paths), ...Object.values(paths).map((p) => `/api/assets/link?path=${encodeURIComponent(p)}`),
    `${paths.model}?download=1`, `${paths.model}/`, paths.model.toUpperCase(), `/models/../${stamp}`, '/models/%2e%2e/package.json', '/models/..%2fpackage.json',
    `/api/models/${rows.model}/download`, `/api/models/${rows.model}`, `/api/videos/${rows.video}`, `/api/resources/${rows.resource}`];
  const leaks = [];
  const variants = [
    ['no credentials', {}],
    ['garbage bearer token', { headers: { Authorization: 'Bearer not-a-real-token' } }],
    ['empty bearer', { headers: { Authorization: 'Bearer ' } }],
    ['bad cookie', { headers: { Cookie: 'anatolearn_session=garbage' } }],
    ['range request', { headers: { Range: 'bytes=0-9' } }],
    ['HEAD request', { method: 'HEAD' }],
  ];
  for (const url of urls) for (const [label, options] of variants) {
    const res = await fetchRaw(url, options);
    if (res.status === 200 || res.status === 206 || res.body.includes(secret)) leaks.push(`${label} ${options.method || 'GET'} ${url} -> ${res.status}`);
    else if (res.status !== 401 && res.status !== 404) leaks.push(`${label} ${options.method || 'GET'} ${url} -> unexpected ${res.status}`);
  }
  assert.deepEqual(leaks, []);
});

test('a session that was signed out is refused afterwards', async () => {
  const auth = h.users.student.auth;
  assert.equal((await fetchRaw(paths.model, { headers: auth })).status, 200);
  const out = await fetch(`${h.base}/api/auth/logout`, { method: 'POST', headers: auth });
  assert.ok(out.status < 400, `logout answered ${out.status}`);
  const after = await fetchRaw(paths.model, { headers: auth });
  assert.equal(after.status, 401, 'the old token no longer opens files');
  assert.ok(!after.body.includes(secret));
});
