const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');

// T058 (a): administrators manage accounts only (FR-ADM-2). Published shared content is refused to them on every read route,
// while teachers and students still read it and the administrator's own account routes still work.
const stamp = `admc-${Date.now()}`;
let h; let ids;
before(async () => {
  h = await harness(stamp, [['student', 'student'], ['teacher', 'teacher'], ['admin', 'admin']]);
  const one = async (sql, args) => (await pool.query(sql, args)).rows[0].id;
  ids = {
    model: await one("INSERT INTO models(title,file_path,is_published,program_id,is_downloadable,file_size) VALUES($1,'/models/none.glb',true,NULL,true,1) RETURNING id", [`${stamp}-model`]),
    video: await one("INSERT INTO videos(title,video_path,is_published,program_id) VALUES($1,'/videos/none.mp4',true,NULL) RETURNING id", [`${stamp}-video`]),
    resource: await one("INSERT INTO resources(title,file_path,resource_type,is_published,program_id) VALUES($1,'/resources/none.pdf','pdf',true,NULL) RETURNING id", [`${stamp}-resource`]),
    quiz: await one("INSERT INTO quizzes(title,is_published,program_id) VALUES($1,true,NULL) RETURNING id", [`${stamp}-quiz`]),
  };
});
after(async () => {
  await pool.query('DELETE FROM quizzes WHERE id = $1', [ids.quiz]);
  await pool.query('DELETE FROM resources WHERE id = $1', [ids.resource]);
  await pool.query('DELETE FROM videos WHERE id = $1', [ids.video]);
  await pool.query('DELETE FROM models WHERE id = $1', [ids.model]);
  await h?.stop(); await pool.end();
});

const reads = () => [
  `/api/models`, `/api/models/${ids.model}`, `/api/models/${ids.model}/download`, `/api/models/${ids.model}/annotations`,
  `/api/videos`, `/api/videos/${ids.video}`, `/api/resources`, `/api/quizzes`, `/api/quizzes/${ids.quiz}/questions`,
  `/api/quizzes/${ids.quiz}/active`, `/api/search?q=${stamp}`, `/api/assets/link?path=${encodeURIComponent('/models/none.glb')}`,
  '/models/none.glb', '/videos/none.mp4', '/resources/none.pdf', '/thumbnails/none.png', '/captions/none.vtt',
];

test('an administrator is refused with 403 on every learning-content read route', async () => {
  for (const path of reads()) {
    const res = await fetch(`${h.base}${path}`, { headers: h.users.admin.auth });
    assert.equal(res.status, 403, `${path} gave ${res.status}`);
    assert.ok(!(await res.text()).includes(stamp), `${path} leaked content`);
  }
});

test('teachers and students still read the same shared content', async () => {
  for (const who of ['teacher', 'student']) {
    for (const [path, key] of [['/api/models', 'model'], ['/api/videos', 'video'], ['/api/resources', 'resource'], ['/api/quizzes', 'quiz']]) {
      const res = await fetch(`${h.base}${path}`, { headers: h.users[who].auth });
      assert.equal(res.status, 200, `${who} ${path}`);
      assert.ok((await res.json()).some((row) => row.id === ids[key]), `${who} sees the shared ${key}`);
    }
    assert.equal((await fetch(`${h.base}/api/models/${ids.model}`, { headers: h.users[who].auth })).status, 200);
    assert.notEqual((await fetch(`${h.base}/api/models/${ids.model}/download`, { headers: h.users[who].auth, redirect: 'manual' })).status, 403, `${who} download is not refused`);
  }
});

test('the administrator keeps account management and their own profile', async () => {
  for (const path of ['/api/users', '/api/audit-log', '/api/profile']) {
    assert.equal((await fetch(`${h.base}${path}`, { headers: h.users.admin.auth })).status, 200, path);
  }
});

test('administrators cannot read content through the access rule either', () => {
  const { canRead, canDownload } = require('../src/access');
  const shared = { is_published: true, program_id: null, owner_id: null, is_downloadable: true };
  assert.equal(canRead({ role: 'admin', id: 1, program_id: null }, shared), false);
  assert.equal(canDownload({ role: 'admin', id: 1, program_id: null }, shared), false);
  assert.equal(canRead({ role: 'student', id: 2, program_id: 1 }, shared), true);
});
