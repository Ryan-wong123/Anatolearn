const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');

// T020 (NFR-25): deleting or unpublishing a model, label or video leaves linked labels, videos and quizzes in a consistent
// state: no dangling links, no server errors, nothing a student can open that they should not. Each test builds its own content.
const stamp = `ccs-${Date.now()}`;
let h; const made = { models: [], videos: [], quizzes: [] };
const one = async (sql, args) => (await pool.query(sql, args)).rows[0].id;
const content = async () => {
  const model = await one("INSERT INTO models(title,file_path,is_published,program_id,owner_id) VALUES($1,'/models/none.glb',true,1,$2) RETURNING id", [stamp, h.users.teacher.id]); made.models.push(model);
  const label = (name) => one("INSERT INTO annotations(model_id,annotation_type,label,annotation_data) VALUES($1,'point',$2,$3) RETURNING id", [model, name, JSON.stringify({ position: { x: 0, y: 0, z: 0 } })]);
  const a1 = await label('A'), a2 = await label('B');
  const video = await one("INSERT INTO videos(title,video_path,is_published,program_id,owner_id,annotation_id) VALUES($1,'/videos/none.mp4',true,1,$2,$3) RETURNING id", [stamp, h.users.teacher.id, a1]); made.videos.push(video);
  const quiz = await one("INSERT INTO quizzes(title,is_published,program_id) VALUES($1,true,1) RETURNING id", [stamp]); made.quizzes.push(quiz);
  await pool.query("INSERT INTO quiz_questions(quiz_id,question,format,question_config) VALUES($1,'Match','annotation_matching',$2)", [quiz, JSON.stringify({ model_id: model, annotation_ids: [a1, a2] })]);
  return { model, a1, a2, video, quiz };
};
const freshStart = async (quiz) => {   // drop any open attempt so the start is a real one
  const open = await (await h.call(h.users.student, 'GET', `/api/quizzes/${quiz}/active`)).json().catch(() => ({}));
  if (open.session_id) await h.call(h.users.student, 'POST', `/api/quiz-sessions/${open.session_id}/cancel`, {});
  return h.call(h.users.student, 'POST', `/api/quizzes/${quiz}/start`, {});
};
after(async () => {
  await pool.query('DELETE FROM quizzes WHERE id = ANY($1)', [made.quizzes]);
  await pool.query('DELETE FROM videos WHERE id = ANY($1)', [made.videos]);
  await pool.query('DELETE FROM models WHERE id = ANY($1)', [made.models]);
  await h?.stop(); await pool.end();
});

test('deleting a label clears the link on its video, keeps the video, and the quiz fails cleanly', async () => {
  h = await harness(stamp, [['student', 'student'], ['teacher', 'teacher'], ['admin', 'admin']]);
  const c = await content();
  assert.equal((await freshStart(c.quiz)).status, 200, 'control: the quiz starts while everything exists');
  assert.equal((await h.call(h.users.teacher, 'DELETE', `/api/annotations/${c.a1}`)).status, 200);
  const video = (await pool.query('SELECT id, annotation_id, is_published FROM videos WHERE id = $1', [c.video])).rows[0];
  assert.equal(video.annotation_id, null, 'no dangling link to the deleted label');
  assert.equal(video.is_published, true, 'the video itself is untouched');
  assert.equal((await h.call(h.users.student, 'GET', `/api/videos/${c.video}`)).status, 200, 'students can still open the video');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM annotations WHERE id = $1', [c.a2])).rows[0].n, 1, 'other labels stay');
  const start = await freshStart(c.quiz);
  assert.equal(start.status, 409, 'a question that points at the missing label is refused with a message, not a server error');
  assert.match((await start.json()).message, /unavailable/i);
});

test('deleting a model removes its labels, keeps linked videos with the link cleared, and the quiz fails cleanly', async () => {
  const c = await content();
  assert.equal((await h.call(h.users.teacher, 'DELETE', `/api/models/${c.model}`)).status, 200);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM annotations WHERE model_id = $1', [c.model])).rows[0].n, 0, 'labels went with the model');
  const video = (await pool.query('SELECT annotation_id FROM videos WHERE id = $1', [c.video])).rows[0];
  assert.ok(video, 'the video still exists'); assert.equal(video.annotation_id, null, 'its link to the removed label is cleared');
  assert.equal((await h.call(h.users.student, 'GET', `/api/videos/${c.video}`)).status, 200);
  const start = await freshStart(c.quiz);
  assert.equal(start.status, 409); await start.arrayBuffer();
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM quiz_questions WHERE quiz_id = $1', [c.quiz])).rows[0].n, 1, 'the quiz and its question are kept for the teacher to fix');
});

test('unpublishing a model hides it and its labels from students, keeps the data, and republishing restores everything', async () => {
  const c = await content();
  const labels = () => h.call(h.users.student, 'GET', `/api/models/${c.model}/annotations`);
  assert.equal((await labels()).status, 200);
  assert.equal((await h.call(h.users.teacher, 'PATCH', `/api/models/${c.model}/publish`, { is_published: false })).status, 200);
  assert.equal((await h.call(h.users.student, 'GET', `/api/models/${c.model}`)).status, 404, 'the model is hidden');
  assert.equal((await labels()).status, 404, 'its labels are hidden too');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM annotations WHERE model_id = $1', [c.model])).rows[0].n, 2, 'nothing was deleted');
  assert.equal((await pool.query('SELECT annotation_id FROM videos WHERE id = $1', [c.video])).rows[0].annotation_id, c.a1, 'the video keeps its link');
  assert.equal((await h.call(h.users.teacher, 'GET', `/api/models/${c.model}/annotations`)).status, 200, 'the owning teacher still sees the labels');
  assert.equal((await h.call(h.users.teacher, 'PATCH', `/api/models/${c.model}/publish`, { is_published: true })).status, 200);
  assert.equal((await h.call(h.users.student, 'GET', `/api/models/${c.model}`)).status, 200);
  assert.equal((await labels()).status, 200, 'labels are back');
});

test('unpublishing a video hides it from students without touching its label or the model; deleting it keeps the label', async () => {
  const c = await content();
  assert.equal((await h.call(h.users.teacher, 'PATCH', `/api/videos/${c.video}/publish`, { is_published: false })).status, 200);
  assert.equal((await h.call(h.users.student, 'GET', `/api/videos/${c.video}`)).status, 404, 'the video is hidden');
  const list = await (await h.call(h.users.student, 'GET', '/api/videos')).json();
  assert.ok(!(list.items || list).some?.((v) => v.id === c.video), 'not in the student list');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM annotations WHERE id = $1', [c.a1])).rows[0].n, 1, 'the label stays');
  assert.equal((await h.call(h.users.student, 'GET', `/api/models/${c.model}`)).status, 200, 'the model stays visible');
  assert.equal((await h.call(h.users.teacher, 'DELETE', `/api/videos/${c.video}`)).status, 200);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM annotations WHERE id = $1', [c.a1])).rows[0].n, 1, 'deleting the video keeps the label');
});

test('a quiz with student attempts cannot be deleted; an unused quiz is deleted with its questions; deleting an owner leaves content unowned', async () => {
  const c = await content();
  assert.equal((await freshStart(c.quiz)).status, 200);
  const refused = await h.call(h.users.teacher, 'DELETE', `/api/quizzes/${c.quiz}`);
  assert.equal(refused.status, 409, 'a quiz that students have started is protected');
  assert.match((await refused.json()).message, /cannot be deleted/);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM quiz_questions WHERE quiz_id = $1', [c.quiz])).rows[0].n, 1, 'nothing was removed');
  const unused = await one("INSERT INTO quizzes(title,is_published,program_id) VALUES($1,true,1) RETURNING id", [stamp]); made.quizzes.push(unused);
  await pool.query("INSERT INTO quiz_questions(quiz_id,question,format,option_a,option_b,correct_option) VALUES($1,'Q','mcq','a','b','A')", [unused]);
  assert.equal((await h.call(h.users.teacher, 'DELETE', `/api/quizzes/${unused}`)).status, 200);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM quiz_questions WHERE quiz_id = $1', [unused])).rows[0].n, 0, 'its questions went with it');
  const owned = await one("INSERT INTO models(title,file_path,is_published,program_id,owner_id) VALUES($1,'/models/none2.glb',true,1,$2) RETURNING id", [stamp, h.users.teacher.id]); made.models.push(owned);
  await pool.query('DELETE FROM users WHERE id = $1', [h.users.teacher.id]);
  assert.equal((await pool.query('SELECT owner_id FROM models WHERE id = $1', [owned])).rows[0].owner_id, null, 'content survives, unowned');
  assert.equal((await pool.query('SELECT owner_id FROM videos WHERE id = $1', [c.video])).rows.length, 1, 'videos survive too');
});

// NFR-25: a quiz with a 3D question whose model the student cannot open is not started (409 with a clear message).
test('starting a quiz whose 3D question uses an unpublished model is refused', async () => {
  const model = await one("INSERT INTO models(title,file_path,is_published,program_id) VALUES($1,'/models/none3.glb',false,1) RETURNING id", [stamp]); made.models.push(model);
  const a = await one("INSERT INTO annotations(model_id,annotation_type,label,annotation_data) VALUES($1,'point','A','{}') RETURNING id", [model]);
  const b = await one("INSERT INTO annotations(model_id,annotation_type,label,annotation_data) VALUES($1,'point','B','{}') RETURNING id", [model]);
  const quiz = await one("INSERT INTO quizzes(title,is_published,program_id) VALUES($1,true,1) RETURNING id", [stamp]); made.quizzes.push(quiz);
  await pool.query("INSERT INTO quiz_questions(quiz_id,question,format,question_config) VALUES($1,'Match','annotation_matching',$2)", [quiz, JSON.stringify({ model_id: model, annotation_ids: [a, b] })]);
  const refused = await freshStart(quiz);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).message, /3D question whose model is not available/);
  assert.equal((await pool.query('SELECT count(*)::int n FROM quiz_sessions WHERE quiz_id=$1', [quiz])).rows[0].n, 0, 'no session is created');
  await pool.query('UPDATE models SET is_published=true WHERE id=$1', [model]);
  assert.equal((await freshStart(quiz)).status, 200, 'control: it starts once the model is published');
  await pool.query('UPDATE models SET program_id=2 WHERE id=$1', [model]);
  const open = await (await h.call(h.users.student, 'GET', `/api/quizzes/${quiz}/active`)).json().catch(() => ({}));
  if (open.session_id) await h.call(h.users.student, 'POST', `/api/quiz-sessions/${open.session_id}/cancel`, {});
  assert.equal((await h.call(h.users.student, 'POST', `/api/quizzes/${quiz}/start`, {})).status, 409, 'a model in another programme also refuses the start');
});
