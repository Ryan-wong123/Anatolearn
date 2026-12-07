// Starts the real app on a random port with throwaway accounts for each role, signed in with bearer tokens.
// Usage: const h = await harness('stamp', ['student', 'teacher']); h.users.student.auth; await h.stop().
const bcrypt = require('bcryptjs');
process.env.DISABLE_RATE_LIMIT = 'true';
const pool = require('../../src/db');
const app = require('../../src/app');

async function harness(stamp, roles = ['student', 'teacher'], { programId = 1 } = {}) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const users = {};
  const passwordHash = await bcrypt.hash('Maple9Window', 4);
  const login = async (email) => {
    const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Maple9Window' }) });
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('anatolearn_session='));
    if (!cookie) throw new Error(`login failed: ${res.status}`);
    return { Authorization: `Bearer ${decodeURIComponent(cookie.split(';')[0].split('=').slice(1).join('='))}` };
  };
  for (const entry of roles) {
    const [role, label = role] = Array.isArray(entry) ? entry : [entry];
    const email = `${stamp}-${label}@example.test`;
    const id = (await pool.query('INSERT INTO users(name,email,password_hash,role,program_id) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [`${stamp}-${label}`, email, passwordHash, role, role === 'admin' ? null : programId])).rows[0].id;
    users[label] = { id, role, email, auth: await login(email) };
  }
  const call = (user, method, path, body) => fetch(base + path, { method, headers: { ...(user?.auth || {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  // Removes everything the stamp created. Call in `finally`; closes the pool, so call it last in the file.
  async function stop() {
    await new Promise((resolve) => server.close(resolve));
    await pool.query("DELETE FROM audit_log WHERE actor_name LIKE $1 OR detail::text LIKE $2", [`${stamp}%`, `%${stamp}%`]).catch(() => {});
    await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)', [`${stamp}-%`]);
    await pool.query('DELETE FROM downloads WHERE downloaded_by IN (SELECT id FROM users WHERE email LIKE $1)', [`${stamp}-%`]);
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`${stamp}-%`]);
  }
  return { base, users, call, stop, pool };
}
module.exports = { harness, pool };
