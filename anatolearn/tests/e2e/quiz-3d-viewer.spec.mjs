import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, go, newStamp, pool, signIn } from './helpers.mjs';

// T060 (NFR-6): the quiz 3D question viewer, like the model viewer, draws only while something changes. WebGL draw calls are counted
// inside the page: none when the question is idle, some while the camera is dragged and while damping settles, none again once it
// has settled, a burst after a resize and none after that.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeSketchfabGlb } = backend('./tests/helpers/makeSketchfabGlb.js');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('q3d');
const file = `/models/anatomy/${stamp}.glb`;
let student, modelId, quizId;

test.beforeAll(async () => {
  student = await createUser(stamp, 'student', 'Student');
  mkdirSync(join(publicDir, 'models', 'anatomy'), { recursive: true });
  const bytes = await makeSketchfabGlb({ segments: 60 });
  writeFileSync(join(publicDir, file), bytes);
  modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,1,$3) RETURNING id', [`Model ${stamp}`, file, bytes.length])).rows[0].id;
  const label = async (name, x) => (await pool.query("INSERT INTO annotations(model_id,annotation_type,label,annotation_data) VALUES($1,'point',$2,$3) RETURNING id",
    [modelId, name, JSON.stringify({ position: { x, y: 0, z: Math.sqrt(1 - x * x) }, view: { x: 0, y: 0, z: 1 } })])).rows[0].id;
  const ids = [await label(`Left ${stamp}`, -0.5), await label(`Right ${stamp}`, 0.5)];
  quizId = (await pool.query('INSERT INTO quizzes(title,is_published,program_id) VALUES($1,true,1) RETURNING id', [`Quiz ${stamp}`])).rows[0].id;
  await pool.query("INSERT INTO quiz_questions(quiz_id,question,format,question_config) VALUES($1,'Match the structures','annotation_matching',$2)", [quizId, JSON.stringify({ model_id: modelId, annotation_ids: ids })]);
});
test.afterAll(async () => {
  await pool.query('DELETE FROM quizzes WHERE id = $1', [quizId]);
  await pool.query('DELETE FROM models WHERE id = $1', [modelId]);
  await cleanup(stamp);
  rmSync(join(publicDir, file), { force: true });
});

test('the quiz 3D question stops drawing when idle and draws again when the camera moves or the window resizes', async ({ page }) => {
  await page.addInitScript(() => {
    window.__draws = 0;
    for (const name of ['WebGLRenderingContext', 'WebGL2RenderingContext']) {
      const proto = window[name]?.prototype; if (!proto) continue;
      for (const call of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
        const original = proto[call]; if (!original) continue;
        proto[call] = function (...args) { window.__draws += 1; return original.apply(this, args); };
      }
    }
  });
  await signIn(page, student);
  await go(page, '/quizzes');
  await page.getByText(`Quiz ${stamp}`, { exact: true }).first().locator('xpath=ancestor::div[.//button[normalize-space()="Start Quiz"]][1]').getByRole('button', { name: 'Start Quiz', exact: true }).click();
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeAttached();
  await expect(page.getByText('Loading 3D model…')).toHaveCount(0);
  const draws = () => page.evaluate(() => window.__draws);
  const idleFor = async (ms) => { const before = await draws(); await page.waitForTimeout(ms); return (await draws()) - before; };
  // Damping keeps the camera moving for a while after the last input (longer on a slow software renderer): wait until drawing stops.
  const settled = async (label) => {
    const deadline = Date.now() + 10000;
    while (await idleFor(700) !== 0) expect(Date.now(), `${label}: drawing never stopped`).toBeLessThan(deadline);
  };

  expect(await draws(), 'the scene was drawn at least once').toBeGreaterThan(0);
  await settled('after the model loaded');
  expect(await idleFor(1000), 'draw calls while idle').toBe(0);

  const box = await canvas.boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const before = await draws();
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(cx + i * 12, cy + i * 3); await page.waitForTimeout(16); }
  await page.mouse.up();
  expect((await draws()) - before, 'draw calls while the camera moves').toBeGreaterThan(0);
  expect(await idleFor(1000), 'damping keeps drawing after the pointer is released').toBeGreaterThan(0);
  await settled('after the camera moved');
  expect(await idleFor(1000), 'draw calls after the camera settles').toBe(0);

  const resized = await draws();
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(500);
  expect((await draws()) - resized, 'draw calls after a resize').toBeGreaterThan(0);
  await settled('after the resize');
  expect(await idleFor(1000), 'draw calls after the resize settles').toBe(0);
  // Resizing clears a WebGL canvas, so the model must have been drawn again: a clearly non-background share of pixels remains.
  const shot = (await canvas.screenshot()).toString('base64');
  const covered = await page.evaluate(async (data) => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
    const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data; let different = 0;
    for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - px[0]) > 24 || Math.abs(px[i + 1] - px[1]) > 24 || Math.abs(px[i + 2] - px[2]) > 24) different += 1;
    return different / (px.length / 4);
  }, shot);
  expect(covered, 'the model is still visible after the resize').toBeGreaterThan(0.01);
});
