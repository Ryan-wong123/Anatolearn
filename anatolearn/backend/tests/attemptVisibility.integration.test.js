const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');

// T019 (FR-17, FR-18): a student sees only their own attempts; the teacher who owns the quiz sees all of them; a teacher who
// does not own it sees none. Checked on every read route that takes an attempt or quiz id, with real attempts for two students.
const stamp = `atv-${Date.now()}`;
let h, quizId, questionId; const attemptOf = {};
after(async () => {
  if (quizId) await pool.query('DELETE FROM quizzes WHERE id = $1', [quizId]);
  await h?.stop(); await pool.end();
});

test('setup: two students each complete the quiz', async () => {
  h = await harness(stamp, [['student', 'alice'], ['student', 'bob'], ['student', 'carol'], ['teacher', 'owner'], ['teacher', 'other']]);
  quizId = (await pool.query('INSERT INTO quizzes(title,is_published,program_id,owner_id) VALUES($1,true,1,$2) RETURNING id', [stamp, h.users.owner.id])).rows[0].id;
  questionId = (await pool.query("INSERT INTO quiz_questions(quiz_id,question,format,option_a,option_b,option_c,option_d,correct_option) VALUES($1,'Which?','mcq','one','two','three','four','A') RETURNING id", [quizId])).rows[0].id;
  for (const [name, option] of [['alice', 'A'], ['bob', 'B']]) {
    const session = await (await h.call(h.users[name], 'POST', `/api/quizzes/${quizId}/start`, {})).json();
    const res = await h.call(h.users[name], 'POST', `/api/quizzes/${quizId}/submit`, { session_id: session.session_id, answers: [{ question_id: questionId, selected_option: option }] });
    assert.equal(res.status, 200);
    attemptOf[name] = (await pool.query('SELECT id FROM quiz_attempts WHERE quiz_id = $1 AND student_id = $2', [quizId, h.users[name].id])).rows[0].id;
  }
});

test('a student lists only their own attempts', async () => {
  for (const [name, other] of [['alice', 'bob'], ['bob', 'alice']]) {
    const rows = await (await h.call(h.users[name], 'GET', '/api/students/me/attempts')).json();
    const ours = rows.filter((row) => row.quiz_id === quizId);
    assert.deepEqual(ours.map((row) => row.id), [attemptOf[name]], `${name} sees exactly one attempt`);
    assert.equal(rows.some((row) => row.id === attemptOf[other]), false, `${name} cannot see ${other}'s attempt`);
  }
  assert.deepEqual(await (await h.call(h.users.carol, 'GET', '/api/students/me/attempts')).json(), [], 'a student with no attempts sees none');
});

test("a student cannot read another student's attempt or answers, and gets the same 404 as for a missing one", async () => {
  const missing = (await h.call(h.users.alice, 'GET', '/api/attempts/999999999')).status;
  for (const [reader, owner] of [['alice', 'bob'], ['bob', 'alice'], ['carol', 'alice']]) {
    for (const path of [`/api/attempts/${attemptOf[owner]}`, `/api/attempts/${attemptOf[owner]}/answers`]) {
      const res = await h.call(h.users[reader], 'GET', path);
      assert.equal(res.status, 404, `${reader} reading ${path}`);
      assert.equal(res.status, missing, 'indistinguishable from a missing attempt');
      assert.equal((await res.text()).includes(h.users[owner].email), false);
    }
  }
  for (const name of ['alice', 'bob']) {
    assert.equal((await h.call(h.users[name], 'GET', `/api/attempts/${attemptOf[name]}`)).status, 200, `${name} reads their own attempt`);
    assert.equal((await h.call(h.users[name], 'GET', `/api/attempts/${attemptOf[name]}/answers`)).status, 200);
  }
});

test('a student cannot list the attempts of a quiz', async () => {
  for (const name of ['alice', 'bob']) for (const suffix of ['attempts', 'attempts/pending']) {
    const res = await h.call(h.users[name], 'GET', `/api/quizzes/${quizId}/${suffix}`);
    assert.ok([403, 404].includes(res.status), `${name} on ${suffix}: ${res.status}`);
    assert.equal((await res.text()).includes(stamp + '-'), false, 'no attempt data in the refusal');
  }
});

test('the owning teacher sees every attempt, with the student named', async () => {
  const rows = await (await h.call(h.users.owner, 'GET', `/api/quizzes/${quizId}/attempts`)).json();
  assert.deepEqual(rows.map((row) => row.id).sort(), [attemptOf.alice, attemptOf.bob].sort());
  assert.deepEqual(rows.map((row) => row.student_name).sort(), [`${stamp}-alice`, `${stamp}-bob`]);
  for (const name of ['alice', 'bob']) {
    assert.equal((await h.call(h.users.owner, 'GET', `/api/attempts/${attemptOf[name]}`)).status, 200);
    const answers = await (await h.call(h.users.owner, 'GET', `/api/attempts/${attemptOf[name]}/answers`)).json();
    assert.equal(answers.length, 1);
    assert.equal(answers[0].correct_option, 'A', 'the teacher sees the answer key');
  }
});

test("a teacher who does not own the quiz cannot see its students' attempts", async () => {
  const list = await h.call(h.users.other, 'GET', `/api/quizzes/${quizId}/attempts`);
  assert.notEqual(list.status, 200, `list: ${list.status}`);
  assert.equal((await list.text()).includes(`${stamp}-alice`), false);
  for (const name of ['alice', 'bob']) for (const suffix of ['', '/answers']) {
    const res = await h.call(h.users.other, 'GET', `/api/attempts/${attemptOf[name]}${suffix}`);
    assert.equal(res.status, 404, `attempt ${name}${suffix}`);
  }
});

test('signed-out requests see no attempts', async () => {
  for (const path of ['/api/students/me/attempts', `/api/attempts/${attemptOf.alice}`, `/api/attempts/${attemptOf.alice}/answers`, `/api/quizzes/${quizId}/attempts`])
    assert.equal((await h.call(null, 'GET', path)).status, 401, path);
});
