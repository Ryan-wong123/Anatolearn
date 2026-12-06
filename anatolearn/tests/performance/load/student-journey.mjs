// Load test for SC-007 / NFR-8: N concurrent students run the same journey against a running AnatoLearn backend.
//   sign in -> list models, videos, quizzes -> (a share of the users) download the model or the video -> own attempts
// No dependencies beyond Node 22 (global fetch). Reports latency percentiles, error rate and bytes per step as JSON.
//
// Usage:  BASE_URL=http://localhost:5057 node tests/performance/load/student-journey.mjs
// Settings (environment):
//   BASE_URL        target origin (default http://localhost:5000); use the real ingress host for a staging run
//   USERS           concurrent virtual students (default 1000)
//   RAMP_SECONDS    spread the sign-ins over this many seconds (default 30)
//   HEAVY_SHARE     share of users that also load the model or video (default 0.5, the owner's assumption)
//   ASSET_SPLIT     of the heavy users, the share that load the model rather than the video (default 0.5)
//   THINK_MS        pause between steps (default 500)
//   ORIGIN          Origin header, must be allowed by the backend's FRONTEND_ORIGINS (default BASE_URL)
// Accounts must exist as loadtest-<n>@example.test; create them with seed.mjs.
import { writeFileSync, mkdirSync } from 'node:fs';

const BASE = (process.env.BASE_URL || 'http://localhost:5000').replace(/\/$/, '');
const ORIGIN = process.env.ORIGIN || BASE;
const USERS = Number(process.env.USERS || 1000);
const RAMP = Number(process.env.RAMP_SECONDS || 30) * 1000;
const HEAVY = Number(process.env.HEAVY_SHARE ?? 0.5);
const SPLIT = Number(process.env.ASSET_SPLIT ?? 0.5);
const THINK = Number(process.env.THINK_MS || 500);
const PASSWORD = 'Maple9Window';

const samples = {};   // step -> { ms: [], errors: 0, bytes: 0 }
const record = (step, ms, ok, bytes = 0, reason = '') => {
  const s = (samples[step] ||= { ms: [], errors: 0, bytes: 0, reasons: {} });
  s.ms.push(ms); s.bytes += bytes;
  if (!ok) { s.errors++; s.reasons[reason || 'unknown'] = (s.reasons[reason || 'unknown'] || 0) + 1; }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, p) => { const a = [...arr].sort((x, y) => x - y); return a.length ? Math.round(a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)]) : 0; };

async function timed(step, url, init, { stream = false } = {}) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, init);
    let bytes = 0;
    if (stream && res.body) { for await (const chunk of res.body) bytes += chunk.length; }
    else bytes = (await res.arrayBuffer()).byteLength;
    record(step, performance.now() - t0, res.ok, bytes, `HTTP ${res.status}`);
    return res.ok ? res : null;
  } catch (err) { record(step, performance.now() - t0, false, 0, String(err.cause?.code || err.cause?.message || err.message)); return null; }
}

async function student(n) {
  await sleep((n / USERS) * RAMP);
  const login = await timed('login', `${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ email: `loadtest-${n}@example.test`, password: PASSWORD }), redirect: 'manual',
  });
  if (!login) return;
  // The session and CSRF cookies are on the login response headers (still readable after the body was consumed).
  const cookies = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const headers = { Cookie: cookies, Origin: ORIGIN };
  await sleep(THINK);
  const models = await timedJson('list models', `${BASE}/api/models`, headers);
  await sleep(THINK);
  const videos = await timedJson('list videos', `${BASE}/api/videos`, headers);
  await sleep(THINK);
  await timed('list quizzes', `${BASE}/api/quizzes`, { headers });
  if (Math.random() < HEAVY) {
    if (Math.random() < SPLIT) {
      const model = models?.find((m) => m.title === 'loadtest model') || models?.[0];
      if (model) { await timed('model detail', `${BASE}/api/models/${model.id}`, { headers }); await timed('model file', `${BASE}${model.file_path}`, { headers }, { stream: true }); }
    } else {
      const video = videos?.find((v) => v.title === 'loadtest video') || videos?.[0];
      if (video) await timed('video file', `${BASE}${video.video_path}`, { headers }, { stream: true });
    }
  }
  await sleep(THINK);
  await timed('my attempts', `${BASE}/api/students/me/attempts`, { headers });
}

async function timedJson(step, url, headers) {
  const t0 = performance.now();
  try { const res = await fetch(url, { headers }); const body = await res.json().catch(() => null); record(step, performance.now() - t0, res.ok, 0, `HTTP ${res.status}`); return res.ok ? body : null; }
  catch (err) { record(step, performance.now() - t0, false, 0, String(err.cause?.code || err.cause?.message || err.message)); return null; }
}

console.log(`Target ${BASE}: ${USERS} students over ${RAMP / 1000}s, ${Math.round(HEAVY * 100)}% load a model or video.`);
const started = performance.now();
await Promise.all(Array.from({ length: USERS }, (_, i) => student(i + 1)));
const seconds = (performance.now() - started) / 1000;
const steps = Object.fromEntries(Object.entries(samples).map(([k, s]) => [k, {
  requests: s.ms.length, errors: s.errors, errorRate: +(s.errors / s.ms.length).toFixed(4), p50: pct(s.ms, 50), p95: pct(s.ms, 95), p99: pct(s.ms, 99), max: Math.round(Math.max(...s.ms)), megabytes: Math.round(s.bytes / 1e6), ...(s.errors ? { failureReasons: s.reasons } : {}),
}]));
const total = Object.values(samples).reduce((a, s) => ({ n: a.n + s.ms.length, e: a.e + s.errors }), { n: 0, e: 0 });
const report = { date: new Date().toISOString(), target: BASE, users: USERS, rampSeconds: RAMP / 1000, heavyShare: HEAVY, durationSeconds: +seconds.toFixed(1), totalRequests: total.n, totalErrors: total.e, errorRate: +(total.e / total.n).toFixed(4), steps };
mkdirSync('test-results/performance', { recursive: true });
writeFileSync('test-results/performance/student-journey.json', JSON.stringify(report, null, 2));
console.table(Object.fromEntries(Object.entries(steps).map(([k, { failureReasons, ...rest }]) => [k, rest])));
for (const [k, v] of Object.entries(steps)) if (v.failureReasons) console.log(`Failures in '${k}':`, JSON.stringify(v.failureReasons));
console.log(`Total requests ${total.n}, errors ${total.e} (${(report.errorRate * 100).toFixed(2)}%), ${report.durationSeconds}s. Report: test-results/performance/student-journey.json`);
