const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');
const fs = require('node:fs');
const path = require('node:path');
const { contractRoutes, concretePath } = require('./helpers/routeInventory');

// The restricted routes come from the route contract (the specification), not from the code, so removing a guard in the code
// makes this test fail instead of silently shrinking the list. routeGuards.test.js keeps the contract and the code in step.
const contract = contractRoutes(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'specs', '001-anatolearn-platform', 'contracts', 'api-routes.md'), 'utf8'));
const restrictedRoutes = () => contract.filter((route) => route.guards.includes('requireTeacher') || route.guards.includes('requireAdmin'));
// T010: a student is refused on every teacher-only and admin-only route by direct request (no UI), and nothing changes.
const TABLES = ['models', 'videos', 'resources', 'quizzes', 'quiz_questions', 'annotations', 'announcements', 'users', 'question_bank', 'quiz_attempts', 'downloads'];
const counts = async () => Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n])));
const stamp = `swd-${Date.now()}`;
let h;
after(async () => {
  // By title, so a failed run does not leave content behind.
  for (const table of ['models', 'videos', 'resources', 'quizzes']) await pool.query(`DELETE FROM ${table} WHERE title = $1`, [stamp]);
  await h?.stop(); await pool.end();
});

test('a student gets 403 or 404 on every teacher-only and admin-only route and nothing changes', async () => {
  h = await harness(stamp, ['student']);
  const restricted = restrictedRoutes();
  assert.ok(restricted.length >= 50, `found ${restricted.length} restricted routes`);
  assert.ok(restricted.some((route) => route.method !== 'GET'), 'includes write routes');
  // Real, published, in-programme content, so a refusal is the role check and not a missing or hidden row.
  const q = async (sql, args) => (await pool.query(sql, args)).rows[0].id;
  const ids = {
    models: await q("INSERT INTO models(title,file_path,is_published,program_id) VALUES($1,'/models/none.glb',true,1) RETURNING id", [stamp]),
    videos: await q("INSERT INTO videos(title,video_path,is_published,program_id) VALUES($1,'/videos/none.mp4',true,1) RETURNING id", [stamp]),
    resources: await q("INSERT INTO resources(title,resource_type,file_path,is_published,program_id) VALUES($1,'pdf','/resources/none.pdf',true,1) RETURNING id", [stamp]),
    quizzes: await q("INSERT INTO quizzes(title,is_published,program_id) VALUES($1,true,1) RETURNING id", [stamp]),
  };
  const before = await counts();
  const results = [];
  const idFor = (route) => ids[(/^\/api\/(models|videos|resources|quizzes)\//.exec(route.path) || [])[1]] ?? 1;
  for (const route of restricted) {
    const body = route.method === 'GET' ? undefined : {};
    const res = await h.call(h.users.student, route.method, concretePath(route.path, { id: idFor(route) }), body);
    results.push({ key: route.key, status: res.status, admin: route.guards.includes('requireAdmin') });
    await res.arrayBuffer();
  }
  const allowed = results.filter((r) => ![403, 404].includes(r.status));
  assert.deepEqual(allowed, [], `a student was not refused: ${allowed.map((r) => `${r.key} -> ${r.status}`).join(', ')}`);
  const wrongCode = results.filter((r) => r.status !== 403).map((r) => `${r.key} -> ${r.status}`);
  assert.deepEqual(wrongCode, [], 'refusal is a role check (403), not an accident of a missing row');
  assert.deepEqual(await counts(), before, 'no table changed');
  await pool.query('DELETE FROM models WHERE id = $1', [ids.models]); await pool.query('DELETE FROM videos WHERE id = $1', [ids.videos]);
  await pool.query('DELETE FROM resources WHERE id = $1', [ids.resources]); await pool.query('DELETE FROM quizzes WHERE id = $1', [ids.quizzes]);
});

test('signed-out requests are refused on the same routes (401)', async () => {
  const restricted = restrictedRoutes();
  const bad = [];
  for (const route of restricted) {
    const res = await h.call(null, route.method, concretePath(route.path), route.method === 'GET' ? undefined : {});
    if (res.status !== 401) bad.push(`${route.key} -> ${res.status}`);
    await res.arrayBuffer();
  }
  assert.deepEqual(bad, []);
});
