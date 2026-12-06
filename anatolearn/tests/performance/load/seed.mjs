// Seeds the data the student-journey load test needs: N student accounts, one published model of PERF_MODEL_MB (a synthetic
// GLB) and one published video of PERF_VIDEO_MB (synthetic bytes), all prefixed with the stamp so `--cleanup` removes them.
// Needs DATABASE_URL (the target's database) and PUBLIC_DIR (the target backend's teaching-file directory, local storage only).
// Usage: node tests/performance/load/seed.mjs [--users 1000] | node tests/performance/load/seed.mjs --cleanup
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeGlb } from '../make-glb.mjs';

const backend = createRequire(fileURLToPath(new URL('../../../backend/', import.meta.url)));
const pool = backend('./src/db.js');
const bcrypt = backend('bcryptjs');
const args = process.argv.slice(2);
const users = Number(args[args.indexOf('--users') + 1]) || 1000;
const STAMP = 'loadtest';
export const PASSWORD = 'Maple9Window';
const publicDir = process.env.PUBLIC_DIR;

async function cleanup() {
  await pool.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)', [`${STAMP}-%`]);
  await pool.query('DELETE FROM audit_log WHERE actor_name LIKE $1', [`${STAMP}-%`]);
  await pool.query('DELETE FROM models WHERE title LIKE $1', [`${STAMP}%`]);
  await pool.query('DELETE FROM videos WHERE title LIKE $1', [`${STAMP}%`]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${STAMP}-%`]);
  if (publicDir) { rmSync(join(publicDir, 'models/anatomy', `${STAMP}.glb`), { force: true }); rmSync(join(publicDir, 'videos', `${STAMP}.mp4`), { force: true }); }
}

if (args.includes('--cleanup')) { await cleanup(); console.log('Load-test data removed.'); await pool.end(); process.exit(0); }
if (!publicDir) { console.error('Set PUBLIC_DIR to the backend teaching-file directory.'); process.exit(1); }
await cleanup();
const hash = await bcrypt.hash(PASSWORD, 10);   // realistic login cost: the server verifies a cost-10 hash per sign-in
await pool.query(`INSERT INTO users(name,email,password_hash,role,program_id)
  SELECT 'Load student ' || n, $1 || '-' || n || '@example.test', $2, 'student', 1 + (n % 4) FROM generate_series(1, $3::int) AS n`, [STAMP, hash, users]);
const modelMb = Number(process.env.PERF_MODEL_MB || 50), videoMb = Number(process.env.PERF_VIDEO_MB || 20);
const modelBytes = writeGlb(join(publicDir, 'models/anatomy', `${STAMP}.glb`), modelMb * 1e6);
mkdirSync(join(publicDir, 'videos'), { recursive: true });
writeFileSync(join(publicDir, 'videos', `${STAMP}.mp4`), Buffer.alloc(videoMb * 1e6, 1));
// program_id NULL = shared content, visible to every programme.
await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,NULL,$3)', [`${STAMP} model`, `/models/anatomy/${STAMP}.glb`, modelBytes]);
await pool.query('INSERT INTO videos(title,video_path,is_published,program_id,file_size) VALUES($1,$2,true,NULL,$3)', [`${STAMP} video`, `/videos/${STAMP}.mp4`, videoMb * 1e6]);
console.log(`Seeded ${users} students (loadtest-<n>@example.test / ${PASSWORD}), a ${modelMb} MB model and a ${videoMb} MB video.`);
await pool.end();
