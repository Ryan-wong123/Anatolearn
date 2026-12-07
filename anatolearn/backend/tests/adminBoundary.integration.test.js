const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.TEACHER_INVITE_CODE = 'invite-code-for-tests-0123456789';
const { harness, pool } = require('./helpers/apiHarness');
const { contractRoutes, concretePath } = require('./helpers/routeInventory');

// T024: nobody can become an administrator through registration or their own profile, and teacher and student sessions are
// refused on every administrator route (users, audit log, transfers). Admin routes come from the route contract.
const contract = contractRoutes(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'specs', '001-anatolearn-platform', 'contracts', 'api-routes.md'), 'utf8'));
const adminRoutes = contract.filter((route) => route.guards.includes('requireAdmin'));
const stamp = `adm-${Date.now()}`;
let h;
const admins = async () => (await pool.query("SELECT count(*)::int AS n FROM users WHERE role = 'admin'")).rows[0].n;
const register = (body) => fetch(`${h.base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
after(async () => { await h?.stop(); await pool.end(); });

test('registration can never produce an administrator, with or without the teacher invite code', async () => {
  h = await harness(stamp, [['student', 'student'], ['teacher', 'teacher'], ['admin', 'admin']]);
  const before = await admins();
  const base = { name: 'Reg Test', password: 'Maple9Window-Registry', program_id: 1 };
  const attempts = [];
  let n = 0;
  for (const role of ['admin', 'Admin', 'ADMIN', ' admin', 'admin ', 'admin\u0000', ['admin'], { toString: 'admin' }, null, '']) {
    for (const invite_code of [undefined, 'wrong-code', process.env.TEACHER_INVITE_CODE]) {
      n += 1;
      const email = `${stamp}-reg${n}@example.test`;
      const res = await register({ ...base, email, role, invite_code });
      attempts.push({ role, invite_code, status: res.status });
      assert.ok(res.status >= 400, `role ${JSON.stringify(role)} with code ${invite_code ? 'given' : 'none'} was accepted (${res.status})`);
      assert.equal((await pool.query('SELECT 1 FROM users WHERE email = $1', [email])).rowCount, 0, 'no account was created');
    }
  }
  assert.equal(await admins(), before, 'the number of administrators did not change');
  assert.ok(attempts.length >= 30);

  // Allowed roles give exactly that role, even when the body carries extra admin-looking fields.
  const student = await register({ ...base, email: `${stamp}-ok-student@example.test`, role: 'student', is_admin: true, admin: true, isAdmin: true });
  assert.equal(student.status, 201);
  const teacher = await register({ ...base, email: `${stamp}-ok-teacher@example.test`, role: 'teacher', invite_code: process.env.TEACHER_INVITE_CODE, is_admin: true });
  assert.equal(teacher.status, 201);
  const roles = (await pool.query("SELECT email, role FROM users WHERE email LIKE $1 ORDER BY email", [`${stamp}-ok-%`])).rows;
  assert.deepEqual(roles.map((r) => r.role), ['student', 'teacher']);
  assert.equal(await admins(), before, 'still no new administrator from registration');
});

test('a user cannot make themselves an administrator through their profile', async () => {
  for (const who of ['student', 'teacher']) {
    const res = await h.call(h.users[who], 'PUT', '/api/profile', { name: `${stamp} renamed`, role: 'admin', is_admin: true, is_active: true });
    assert.ok([200, 400].includes(res.status), `profile update answered ${res.status}`);
    assert.equal((await pool.query('SELECT role FROM users WHERE id = $1', [h.users[who].id])).rows[0].role, who, `${who} stays a ${who}`);
  }
});

test('teacher and student sessions are refused on every administrator route', async () => {
  assert.ok(adminRoutes.length >= 8, `found ${adminRoutes.length} administrator routes`);
  assert.ok(adminRoutes.some((route) => route.path === '/api/users') && adminRoutes.some((route) => route.path === '/api/audit-log'));
  const denied = [];
  for (const role of ['student', 'teacher']) for (const route of adminRoutes) {
    const res = await h.call(h.users[role], route.method, concretePath(route.path, { id: h.users[role].id }), route.method === 'GET' ? undefined : {});
    if (res.status !== 403) denied.push(`${role} ${route.key} -> ${res.status}`);
    await res.arrayBuffer();
  }
  assert.deepEqual(denied, [], 'every one is a 403');
  const bad = await h.call({ auth: { Authorization: 'Bearer not-a-real-token' } }, 'GET', '/api/users');
  assert.equal(bad.status, 401, 'a forged token is refused');
  const own = await h.call(h.users.admin, 'GET', '/api/users');
  assert.equal(own.status, 200, 'the administrator account itself still works (the test is not refusing everyone)');
});
