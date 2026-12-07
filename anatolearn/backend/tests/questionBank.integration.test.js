const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');

// T040 (FR-42a, FR-42b): a teacher keeps questions in a bank, organised by body system, and draws them into other quizzes.
// The bank is per teacher; a copy in a quiz is independent of the bank entry; only multiple-choice and open-ended questions
// are banked (a 3D question depends on a model and its labels, which the bank does not store).
const stamp = `qb-${Date.now()}`;
let h, a, b, student;
const made = { quizzes: [], bank: [] };
const json = async (res) => { const text = await res.text(); try { return JSON.parse(text); } catch { return text; } };
const quiz = async (user, title) => { const row = await json(await h.call(user, 'POST', '/api/quizzes', { title: `${stamp} ${title}`, type: 'Mixed', program_id: 1 })); made.quizzes.push(row.id); return row.id; };
const mcq = (text, category) => ({ question: `${stamp} ${text}`, format: 'mcq', category, option_a: 'one', option_b: 'two', option_c: 'three', option_d: 'four', correct_option: 'B' });
const addQuestion = async (user, quizId, body) => { const res = await h.call(user, 'POST', `/api/quizzes/${quizId}/questions`, body); const row = await json(res); assert.equal(res.status, 201, JSON.stringify(row)); return row; };
const bankOf = async (user) => (await json(await h.call(user, 'GET', '/api/question-bank'))).filter((row) => String(row.question).includes(stamp));
const save = async (user, questionId, category) => { const res = await h.call(user, 'POST', `/api/question-bank/from-question/${questionId}`, { category }); if (res.status === 201) { const row = await json(res); made.bank.push(row.id); return { res, row }; } return { res }; };
const bankCount = async () => (await pool.query('SELECT count(*)::int n FROM question_bank WHERE question LIKE $1', [`${stamp}%`])).rows[0].n;

before(async () => {
  h = await harness(stamp, [['student', 'student'], ['teacher', 'a'], ['teacher', 'b']]);
  ({ a, b, student } = h.users);
});
after(async () => {
  await pool.query('DELETE FROM question_bank WHERE question LIKE $1 OR id = ANY($2)', [`${stamp}%`, made.bank]);
  await pool.query('DELETE FROM quiz_attempts WHERE quiz_id = ANY($1)', [made.quizzes]);
  await pool.query('DELETE FROM quizzes WHERE id = ANY($1)', [made.quizzes]);
  await h?.stop(); await pool.end();
});

test('questions are banked by body system and drawn into another quiz as independent copies that students can take', async () => {
  const source = await quiz(a, 'source');
  const q1 = await addQuestion(a, source, mcq('Which muscle flexes the elbow?', 'Muscular'));
  const q2 = await addQuestion(a, source, mcq('Where does gas exchange happen?', 'Respiratory'));
  const q3 = await addQuestion(a, source, { question: `${stamp} Describe the femur`, format: 'open_ended', category: 'Skeletal', model_answer: 'Long bone of the thigh' });
  const saved = [];
  for (const [q, category] of [[q1, 'Muscular'], [q2, 'Respiratory'], [q3, 'Skeletal']]) { const { res, row } = await save(a, q.id, category); assert.equal(res.status, 201); saved.push(row); }
  assert.deepEqual(saved.map((row) => row.category), ['Muscular', 'Respiratory', 'Skeletal']);

  const list = await bankOf(a);
  assert.deepEqual(list.map((row) => row.category), ['Muscular', 'Respiratory', 'Skeletal'], 'the bank is ordered by body system');
  assert.equal(list.find((row) => row.category === 'Skeletal').format, 'open_ended');

  // Draw two entries into a new quiz.
  const target = await quiz(a, 'target');
  for (const entry of [saved[0], saved[2]]) assert.equal((await h.call(a, 'POST', `/api/quizzes/${target}/bank-questions/${entry.id}`, {})).status, 201);
  const copies = (await pool.query('SELECT * FROM quiz_questions WHERE quiz_id = $1 ORDER BY id', [target])).rows;
  assert.deepEqual(copies.map((row) => [row.format, row.category]), [['mcq', 'Muscular'], ['open_ended', 'Skeletal']]);
  assert.equal(copies[0].correct_option, 'B'); assert.equal(copies[0].option_c, 'three'); assert.equal(copies[1].model_answer, 'Long bone of the thigh');
  assert.equal((await pool.query('SELECT count(*)::int n FROM quiz_questions WHERE quiz_id = $1', [source])).rows[0].n, 3, 'the source quiz is unchanged');

  // Changing a bank entry's body system regroups it; the copy keeps what it had; deleting the entry leaves the copy.
  assert.equal((await h.call(a, 'PUT', `/api/question-bank/${saved[0].id}`, { ...saved[0], category: 'Cardiovascular', question: `${stamp} Edited text` })).status, 200);
  assert.equal((await bankOf(a)).find((row) => row.id === saved[0].id).category, 'Cardiovascular');
  assert.equal((await pool.query('SELECT category, question FROM quiz_questions WHERE id = $1', [copies[0].id])).rows[0].category, 'Muscular');
  assert.ok((await pool.query('SELECT question FROM quiz_questions WHERE id = $1', [copies[0].id])).rows[0].question.includes('elbow'));
  assert.equal((await h.call(a, 'DELETE', `/api/question-bank/${saved[2].id}`)).status, 200);
  assert.equal((await pool.query('SELECT count(*)::int n FROM quiz_questions WHERE quiz_id = $1', [target])).rows[0].n, 2);

  // The drawn questions are a working quiz: a student starts it and receives them without the answer key.
  assert.equal((await h.call(a, 'PATCH', `/api/quizzes/${target}/publish`, { is_published: true })).status, 200);
  const started = await h.call(student, 'POST', `/api/quizzes/${target}/start`, {});
  assert.equal(started.status, 200);
  const body = await json(started);
  assert.equal(body.questions.length, 2);
  assert.equal(JSON.stringify(body).includes('Long bone of the thigh'), false, 'the model answer is not sent to the student');
});

test('the bank is private to its teacher and closed to students', async () => {
  const source = await quiz(a, 'private');
  const { row } = await save(a, (await addQuestion(a, source, mcq('Private question', 'Muscular'))).id, 'Muscular');
  assert.equal((await bankOf(b)).length, 0, "another teacher does not see this teacher's entries");
  const own = await quiz(b, 'other teacher quiz');
  assert.equal((await h.call(b, 'POST', `/api/quizzes/${own}/bank-questions/${row.id}`, {})).status, 403, 'cannot draw it');
  assert.equal((await h.call(b, 'PUT', `/api/question-bank/${row.id}`, { ...row, question: 'hijack' })).status, 403, 'cannot edit it');
  assert.equal((await h.call(b, 'DELETE', `/api/question-bank/${row.id}`)).status, 403, 'cannot delete it');
  assert.equal((await h.call(b, 'POST', `/api/question-bank/from-question/${(await pool.query('SELECT id FROM quiz_questions WHERE quiz_id = $1', [source])).rows[0].id}`, { category: 'x' })).status, 404, "cannot bank another teacher's quiz question");
  assert.equal((await pool.query('SELECT question FROM question_bank WHERE id = $1', [row.id])).rows[0].question.includes('hijack'), false);
  for (const [method, path] of [['GET', '/api/question-bank'], ['POST', `/api/question-bank/from-question/1`], ['PUT', `/api/question-bank/${row.id}`], ['DELETE', `/api/question-bank/${row.id}`]]) {
    assert.equal((await h.call(student, method, path, ['PUT', 'POST'].includes(method) ? {} : undefined)).status, 403, `student ${method} ${path}`);
  }
  assert.equal((await h.call(null, 'GET', '/api/question-bank')).status, 401);
});

test('3D questions and over-long body systems are refused instead of breaking the bank or a quiz', async () => {
  const model = (await pool.query("INSERT INTO models(title,file_path,is_published,program_id,owner_id) VALUES($1,'/models/none.glb',true,1,$2) RETURNING id", [`${stamp} model`, a.id])).rows[0].id;
  const mask = { mode: 'fill', meshIndex: 0, position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 }, maskPoints: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.5, y: 0.9 }] };
  try {
    const ids = [];
    for (const label of ['A', 'B']) ids.push((await pool.query("INSERT INTO annotations(model_id,annotation_type,label,annotation_data) VALUES($1,'point',$2,$3) RETURNING id", [model, label, JSON.stringify({ projectedMask: mask })])).rows[0].id);
    const source = await quiz(a, '3d');
    const threeD = await addQuestion(a, source, { question: `${stamp} 3D match`, format: 'annotation_matching', question_config: { model_id: model, annotation_ids: ids } });
    const before = await bankCount();
    const refused = await save(a, threeD.id, '3D');
    assert.equal(refused.res.status, 400);
    assert.match((await json(refused.res)).message, /multiple-choice and open-ended/);
    assert.equal(await bankCount(), before, 'nothing was banked');

    // A 3D row that is somehow in the bank (written directly) cannot be drawn into a quiz: that copy would have no model or labels.
    const stray = (await pool.query("INSERT INTO question_bank(question,format,category,owner_id) VALUES($1,'annotation_matching','3D',$2) RETURNING id", [`${stamp} stray`, a.id])).rows[0].id;
    made.bank.push(stray);
    const target = await quiz(a, 'target');
    assert.equal((await h.call(a, 'POST', `/api/quizzes/${target}/bank-questions/${stray}`, {})).status, 409);
    assert.equal((await pool.query('SELECT count(*)::int n FROM quiz_questions WHERE quiz_id = $1', [target])).rows[0].n, 0);
    const stored = (await pool.query('SELECT * FROM question_bank WHERE id = $1', [stray])).rows[0];
    assert.equal((await h.call(a, 'PUT', `/api/question-bank/${stray}`, { ...stored, question: `${stamp} stray` })).status, 400, 'a bank entry cannot be edited into a 3D question either');
  } finally { await pool.query('DELETE FROM models WHERE id = $1', [model]); }

  const long = 'x'.repeat(101);
  const source = await quiz(a, 'long');
  const q = await addQuestion(a, source, mcq('Category test', 'Muscular'));
  const before = await bankCount();
  const res = await save(a, q.id, long);
  assert.equal(res.res.status, 400); assert.match((await json(res.res)).message, /100 characters/);
  assert.equal(await bankCount(), before);
  const ok = await save(a, q.id, 'y'.repeat(100)); assert.equal(ok.res.status, 201, 'exactly 100 characters is accepted');
  assert.equal((await h.call(a, 'PUT', `/api/question-bank/${ok.row.id}`, { ...ok.row, category: long })).status, 400);
  assert.equal((await pool.query('SELECT category FROM question_bank WHERE id = $1', [ok.row.id])).rows[0].category.length, 100);
  assert.equal((await h.call(a, 'POST', `/api/quizzes/${source}/questions`, mcq('Too long', long))).status, 400, 'a quiz question with an over-long body system is refused too');
});
