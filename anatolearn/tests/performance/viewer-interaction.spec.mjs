import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, createUser, newStamp, pool, signIn } from '../e2e/helpers.mjs';
import { writeGlb } from './make-glb.mjs';

// NFR-6 (T043): how smooth is the 3D viewer while a student orbits, zooms, pans and selects labels on a 50 MB model? A page-wide
// requestAnimationFrame sampler records every frame interval during each gesture; the report gives frames per second, the median and
// 95th percentile interval and the longest frame. "Smooth" is not yet defined with the owner, so this reports and fails only when
// PERF_ENFORCE=1 (against PERF_FPS_FLOOR). Writes test-results/performance/viewer-interaction.json. Settings (environment):
//   PERF_MODEL_MB    model size in MB (default 50)
//   PERF_GESTURE_MS  length of each orbit, zoom and pan gesture (default 2000)
//   PERF_FPS_FLOOR   frame-rate floor used with PERF_ENFORCE=1 (default 30)
const MODEL_MB = Number(process.env.PERF_MODEL_MB || 50);
const GESTURE_MS = Number(process.env.PERF_GESTURE_MS || 2000);
const FPS_FLOOR = Number(process.env.PERF_FPS_FLOOR || 30);
const stamp = newStamp('vint');
let student, modelId;

test.beforeAll(async () => {
  const rel = `/models/anatomy/${stamp}.glb`;
  const bytes = writeGlb(join(process.env.PERF_PUBLIC_DIR, rel), MODEL_MB * 1000 * 1000);
  student = await createUser(stamp, 'student', 'Student');
  modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,1,$3) RETURNING id', [`Interaction ${stamp}`, rel, bytes])).rows[0].id;
  for (const [name, x] of [['Left', -0.5], ['Right', 0.5]]) {
    await pool.query("INSERT INTO annotations(model_id,annotation_type,label,description,annotation_data) VALUES($1,'point',$2,$3,$4)",
      [modelId, `${name} ${stamp}`, `${name} label`, JSON.stringify({ position: { x, y: 0, z: Math.sqrt(1 - x * x) }, view: { x: 0, y: 0, z: 1 } })]);
  }
});
test.afterAll(async () => { await cleanup(stamp); await pool.end(); });

const sampler = () => {
  // Since T058 the viewer draws only on change, so a page-wide frame sampler no longer shows how often the scene is drawn; draw
  // calls are counted too (a frame draws the same number of calls for the same scene).
  window.__draws = 0;
  for (const name of ['WebGLRenderingContext', 'WebGL2RenderingContext']) {
    const proto = window[name]?.prototype; if (!proto) continue;
    for (const call of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const original = proto[call]; if (!original) continue;
      proto[call] = function (...args) { window.__draws += 1; return original.apply(this, args); };
    }
  }
  window.__frames = [];
  const tick = (now) => { window.__frames.push(now); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
};
const mark = (page) => page.evaluate(() => window.__frames.length);
async function summary(page, from) {
  return page.evaluate((start) => {
    const times = window.__frames.slice(Math.max(0, start - 1));
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    if (gaps.length === 0) return { frames: 0, fps: 0, medianMs: null, p95Ms: null, longestMs: null };
    const total = times[times.length - 1] - times[0], pick = (q) => gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))];
    const round = (n) => Math.round(n * 10) / 10;
    return { frames: gaps.length, fps: round((gaps.length / total) * 1000), medianMs: round(pick(0.5)), p95Ms: round(pick(0.95)), longestMs: round(gaps[gaps.length - 1]) };
  }, from);
}
async function gesture(page, name, run) {
  const from = await mark(page);
  const drawsBefore = await page.evaluate(() => window.__draws);
  await run();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return [name, { ...(await summary(page, from)), drawCalls: (await page.evaluate(() => window.__draws)) - drawsBefore }];
}

test(`orbit, zoom, pan and label selection on a ${MODEL_MB} MB model`, async ({ page }) => {
  await page.addInitScript(sampler);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await signIn(page, student);
  await page.goto(`/3dviewer/${modelId}`);
  await page.locator('canvas').first().waitFor({ state: 'attached', timeout: 120_000 });
  await expect(page.getByText('Loading model...')).toHaveCount(0, { timeout: 120_000 });
  await page.waitForTimeout(1500);
  const box = await page.locator('canvas').first().boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
  const steps = Math.max(10, Math.round(GESTURE_MS / 16));
  const drag = async (button, dx, dy) => {
    await page.mouse.move(cx, cy); await page.mouse.down({ button });
    for (let i = 1; i <= steps; i++) { await page.mouse.move(cx + (dx * i) / steps, cy + (dy * i) / steps); await page.waitForTimeout(16); }
    await page.mouse.up({ button });
  };
  const results = Object.fromEntries([
    await gesture(page, 'idle', () => page.waitForTimeout(GESTURE_MS)),
    await gesture(page, 'orbit', () => drag('left', 220, 60)),
    await gesture(page, 'zoom', async () => {
      await page.mouse.move(cx, cy);
      for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, i < steps / 2 ? -40 : 40); await page.waitForTimeout(16); }
    }),
    await gesture(page, 'pan', () => drag('right', -160, 60)),
    await gesture(page, 'labelSelection', async () => {
      for (const name of ['Left', 'Right', 'Left']) { await page.getByRole('button', { name: new RegExp(`\\d+\\. ${name} ${stamp}$`) }).click(); await page.waitForTimeout(600); }
    }),
  ]);
  const report = {
    date: new Date().toISOString(), modelMb: MODEL_MB, gestureMs: GESTURE_MS, viewport: page.viewportSize(), renderer,
    softwareRendered: /swiftshader|llvmpipe|software/i.test(renderer), fpsFloor: FPS_FLOOR, results,
    meetsFloor: Object.entries(results).filter(([name]) => name !== 'idle').every(([, r]) => r.fps >= FPS_FLOOR),
  };
  mkdirSync('test-results/performance', { recursive: true });
  writeFileSync('test-results/performance/viewer-interaction.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  expect(errors, 'page errors during interaction').toEqual([]);
  for (const [name, r] of Object.entries(results)) expect(r.frames, `${name}: frames were sampled`).toBeGreaterThan(0);
  if (process.env.PERF_ENFORCE === '1') for (const [name, r] of Object.entries(results)) if (name !== 'idle') expect(r.fps, `${name} frames per second`).toBeGreaterThanOrEqual(FPS_FLOOR);
});
