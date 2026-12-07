const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');

// T018 (FR-14..FR-16, NFR-16): the quiz timer is enforced by the server clock. A timed attempt can be resumed after a reload
// with the same deadline, is accepted up to ten seconds after the deadline (the browser's automatic submission needs a moment
// to arrive), and is refused after that. Time is moved by back-dating the stored session, so the test does not wait.
const stamp = `qtm-${Date.now()}`;
let h, quizId, questionId;
const attempts = async () => (await pool.query('SELECT count(*)::int AS n FROM quiz_attempts WHERE quiz_id = $1', [quizId])).rows[0].n;
const start = (user) => h.call(user, 'POST', `/api/quizzes/${quizId}/start`, {});
const active = (user) => h.call(user, 'GET', `/api/quizzes/${quizId}/active`);
const submit = (user, sessionId) => h.call(user, 'POST', `/api/quizzes/${quizId}/submit`, { session_id: sessionId, answers: [{ question_id: questionId, selected_option: 'A' }] });
const backdate = (sessionId, seconds) => pool.query("UPDATE quiz_sessions SET expires_at = NOW() - $2 * INTERVAL '1 second' WHERE id = $1", [sessionId, seconds]);
after(async () => {
  if (quizId) await pool.query('DELETE FROM quizzes WHERE id = $1', [quizId]);
  await h?.stop(); await pool.end();
});

test('a timed attempt resumes after a reload with the same deadline and the saved draft, and hides the answer key', async () => {
  h = await harness(stamp, [['student', 'alice'], ['student', 'bob'], ['teacher', 'teacher']]);
  quizId = (await pool.query('INSERT INTO quizzes(title,is_published,program_id,time_limit_seconds) VALUES($1,true,1,600) RETURNING id', [stamp])).rows[0].id;
  questionId = (await pool.query("INSERT INTO quiz_questions(quiz_id,question,format,option_a,option_b,option_c,option_d,correct_option) VALUES($1,'Which?','mcq','one','two','three','four','A') RETURNING id", [quizId])).rows[0].id;

  const first = await (await start(h.users.alice)).json();
  assert.equal(first.resumed, false);
  assert.ok(first.expires_at && new Date(first.expires_at) > new Date(first.server_now), 'has a deadline in the future');
  assert.equal(JSON.stringify(first).includes('correct_option'), false, 'the answer key is not sent to the student');
  const saved = await h.call(h.users.alice, 'PUT', `/api/quiz-sessions/${first.session_id}/draft`, { answers: { [questionId]: 'B' }, revision: 1 });
  assert.equal(saved.status, 200);

  // "Reload": the page asks for the active attempt again.
  const reloaded = await (await active(h.users.alice)).json();
  assert.equal(reloaded.resumed, true);
  assert.equal(reloaded.session_id, first.session_id, 'same attempt');
  assert.equal(reloaded.expires_at, first.expires_at, 'the clock was not reset');
  assert.deepEqual(reloaded.draft_answers, { [questionId]: 'B' });
  const again = await (await start(h.users.alice)).json();
  assert.equal(again.session_id, first.session_id, 'starting again does not create a second attempt');

  // Another student can neither resume nor submit that attempt.
  const bobStart = await (await start(h.users.bob)).json();
  assert.notEqual(bobStart.session_id, first.session_id);
  assert.equal((await submit(h.users.bob, first.session_id)).status, 409, "bob cannot submit alice's attempt");
  await h.call(h.users.alice, 'POST', `/api/quiz-sessions/${first.session_id}/cancel`, {});
  await h.call(h.users.bob, 'POST', `/api/quiz-sessions/${bobStart.session_id}/cancel`, {});
});

test('a submission inside the ten-second grace is accepted and graded', async () => {
  const session = await (await start(h.users.alice)).json();
  await backdate(session.session_id, 5);   // five seconds past the deadline
  const res = await submit(h.users.alice, session.session_id);
  assert.equal(res.status, 200, 'the automatic timeout submission still arrives in time');
  assert.equal(await attempts(), 1);
  assert.equal((await pool.query('SELECT score FROM quiz_attempts WHERE quiz_id = $1', [quizId])).rows[0].score, 100, 'graded from the submitted answers');
  assert.equal((await submit(h.users.alice, session.session_id)).status, 409, 'an attempt cannot be submitted twice');
  assert.equal(await attempts(), 1);
});

test('after the grace the attempt is refused, cannot be resumed, saves no draft, and a new attempt can start', async () => {
  const session = await (await start(h.users.alice)).json();
  await backdate(session.session_id, 15);   // fifteen seconds past the deadline
  const late = await submit(h.users.alice, session.session_id);
  assert.equal(late.status, 409);
  assert.match((await late.json()).message, /time limit has expired/i);
  assert.equal(await attempts(), 1, 'no attempt was recorded for the late submission');
  assert.equal((await h.call(h.users.alice, 'PUT', `/api/quiz-sessions/${session.session_id}/draft`, { answers: {}, revision: 2 })).status, 409, 'no more draft saves');
  const resume = await active(h.users.alice);
  assert.equal(resume.status, 410, 'the expired attempt cannot be resumed');
  const fresh = await (await start(h.users.alice)).json();
  assert.notEqual(fresh.session_id, session.session_id, 'a new attempt starts');
  assert.equal(fresh.resumed, false);
  assert.ok(new Date(fresh.expires_at) > new Date(fresh.server_now));
  await h.call(h.users.alice, 'POST', `/api/quiz-sessions/${fresh.session_id}/cancel`, {});
});

test('the overall session lifetime also ends an attempt, and teachers cannot take a quiz', async () => {
  const session = await (await start(h.users.alice)).json();
  await pool.query("UPDATE quiz_sessions SET session_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1", [session.session_id]);
  assert.equal((await submit(h.users.alice, session.session_id)).status, 409);
  assert.equal(await attempts(), 1, 'still only the one accepted attempt');
  assert.equal((await start(h.users.teacher)).status, 403, 'teachers do not start attempts');
});

test('an untimed quiz has no deadline and is not expired by the timer', async () => {
  await pool.query('UPDATE quizzes SET time_limit_seconds = NULL WHERE id = $1', [quizId]);
  const session = await (await start(h.users.bob)).json();
  assert.equal(session.expires_at, null);
  const res = await submit(h.users.bob, session.session_id);
  assert.equal(res.status, 200);
});
