import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, go, newStamp, pool, quiet, signIn } from './helpers.mjs';

// T055 (FR-3, FR-4, FR-5, FR-6, FR-7, FR-11): a student browses models by body system and body part, searches for a model and a video,
// and in the viewer rotates, zooms and pans the model (the canvas changes) and returns it to the neutral view (the canvas is back to
// what it was). Before this, browse and search were tested only through the API and no test used the camera controls.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeSketchfabGlb } = backend('./tests/helpers/makeSketchfabGlb.js');
const { makeGlb } = backend('./tests/helpers/makeGlb.js');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('xpl');
const SKELETAL = `Skeletal ${stamp}`, MUSCULAR = `Muscular ${stamp}`;
const files = []; let student, viewerModelId; const titles = { femur: `Femur ${stamp}`, biceps: `Biceps ${stamp}`, quads: `Quadriceps ${stamp}`, spin: `Spin ${stamp}` };

async function addModel(title, bodySystem, bodyPart, bytes, neutralView = null) {
  const file = `/models/anatomy/${stamp}-${files.length}.glb`;
  mkdirSync(join(publicDir, 'models', 'anatomy'), { recursive: true });
  writeFileSync(join(publicDir, file), bytes); files.push(file);
  return (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size,body_system,body_part,neutral_view) VALUES($1,$2,true,1,$3,$4,$5,$6) RETURNING id',
    [title, file, bytes.length, bodySystem, bodyPart, neutralView ? JSON.stringify(neutralView) : null])).rows[0].id;
}
test.beforeAll(async () => {
  student = await createUser(stamp, 'student', 'Student');
  const plain = await makeGlb(5);
  await addModel(titles.femur, SKELETAL, 'Leg', plain);
  await addModel(titles.biceps, MUSCULAR, 'Arm', plain);
  await addModel(titles.quads, MUSCULAR, 'Leg', plain);
  // A textured, uneven model for the camera test, with a stored neutral view.
  viewerModelId = await addModel(titles.spin, MUSCULAR, 'Torso', await makeSketchfabGlb({ segments: 60 }), { cameraPosition: { x: 0, y: 0, z: 3 }, target: { x: 0, y: 0, z: 0 } });
  await pool.query('INSERT INTO videos(title,video_path,is_published,program_id) VALUES($1,$2,true,1)', [`Femur lecture ${stamp}`, '/videos/none.webm']);
});
test.afterAll(async () => {
  await pool.query('DELETE FROM videos WHERE title LIKE $1', [`%${stamp}`]);
  await cleanup(stamp);
  for (const file of files) rmSync(join(publicDir, file), { force: true });
});

const card = (page, title) => page.getByRole('heading', { name: title, exact: true });

test('browse by body system and body part, and search, in the model gallery', async ({ page }) => {
  await signIn(page, student);
  await go(page, '/3dviewer');
  await quiet(page);   // the list is empty while it loads, so "not shown" checks below must wait for it to settle first
  for (const title of [titles.femur, titles.biceps, titles.quads, titles.spin]) await expect(card(page, title), `${title} is listed`).toBeVisible();

  await page.getByLabel('Body system').selectOption(MUSCULAR); await quiet(page);
  await expect(card(page, titles.femur)).toHaveCount(0);
  for (const title of [titles.biceps, titles.quads, titles.spin]) await expect(card(page, title)).toBeVisible();
  // The body part list narrows to the parts of the chosen system.
  await expect(page.getByLabel('Body part').locator('option')).toHaveText(['All Body Parts', 'Arm', 'Leg', 'Torso']);

  await page.getByLabel('Body part').selectOption('Leg'); await quiet(page);
  await expect(card(page, titles.quads)).toBeVisible();
  await expect(card(page, titles.biceps)).toHaveCount(0);
  await expect(card(page, titles.spin)).toHaveCount(0);

  // Choosing a system that has no model of the chosen part clears the part instead of leaving an empty combination.
  await page.getByLabel('Body system').selectOption(SKELETAL); await quiet(page);
  await expect(page.getByLabel('Body part')).toHaveValue('Leg');   // the skeletal femur is also a leg model
  await expect(card(page, titles.femur)).toBeVisible();
  await page.getByLabel('Body system').selectOption(''); await quiet(page);
  await page.getByLabel('Body part').selectOption(''); await quiet(page);

  await page.getByPlaceholder('Search models...').fill(`Biceps ${stamp}`); await quiet(page);
  await expect(card(page, titles.biceps)).toBeVisible();
  await expect(card(page, titles.femur)).toHaveCount(0);
  await expect(card(page, titles.quads)).toHaveCount(0);

  await page.getByPlaceholder('Search models...').fill(`nothing matches ${stamp} zzz`); await quiet(page);
  await expect(page.getByText('No models match your search')).toBeVisible();
  await page.getByRole('button', { name: /clear/i }).first().click();
  await expect(card(page, titles.femur)).toBeVisible();
});

test('the search page finds a model and a video, and a result opens it', async ({ page }) => {
  await signIn(page, student);
  await go(page, '/search');
  await page.locator('#search-page-input').fill(stamp);
  await expect(page.getByRole('link', { name: new RegExp(`Femur lecture ${stamp}`) }).first()).toBeVisible();
  const model = page.getByRole('link', { name: new RegExp(`^Femur ${stamp}`) }).first();
  await expect(model).toBeVisible();
  await model.click();
  await expect(page).toHaveURL(/\/3dviewer\/\d+$/);
});

// Fraction of the canvas that differs between two screenshots, worked out inside the page.
async function difference(page, a, b) {
  return page.evaluate(async ([first, second]) => {
    const load = async (data) => { const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode(); const c = document.createElement('canvas'); c.width = image.width; c.height = image.height; const x = c.getContext('2d'); x.drawImage(image, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
    const [p, q] = [await load(first), await load(second)];
    let different = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) > 24 || Math.abs(p[i + 1] - q[i + 1]) > 24 || Math.abs(p[i + 2] - q[i + 2]) > 24) different += 1;
    return different / (p.length / 4);
  }, [a, b]);
}

test('rotate, zoom and pan move the model and "Return to Neutral View" puts it back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await signIn(page, student);
  await go(page, `/3dviewer/${viewerModelId}`);
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeAttached();
  await expect(page.getByText('Loading model...')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Return to Neutral View' })).toBeEnabled();
  const settle = () => page.waitForTimeout(1200);          // damped controls keep moving for a moment after the last input
  const shot = async () => { await settle(); return (await canvas.screenshot()).toString('base64'); };
  const box = await canvas.boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const drag = async (button, dx, dy) => {
    await page.mouse.move(cx, cy); await page.mouse.down({ button });
    for (let i = 1; i <= 20; i++) { await page.mouse.move(cx + (dx * i) / 20, cy + (dy * i) / 20); await page.waitForTimeout(16); }
    await page.mouse.up({ button });
  };
  const start = await shot();
  expect(await difference(page, start, await shot()), 'the view is still when nothing is touched').toBeLessThan(0.002);

  await drag('left', 180, 40);
  const rotated = await shot();
  expect(await difference(page, start, rotated), 'rotating changes the picture').toBeGreaterThan(0.02);
  await page.getByRole('button', { name: 'Return to Neutral View' }).click();
  expect(await difference(page, start, await shot()), 'reset after rotating').toBeLessThan(0.01);

  await page.mouse.move(cx, cy);
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -80); await page.waitForTimeout(16); }
  const zoomed = await shot();
  expect(await difference(page, start, zoomed), 'zooming in changes the picture').toBeGreaterThan(0.02);
  await page.getByRole('button', { name: 'Return to Neutral View' }).click();
  expect(await difference(page, start, await shot()), 'reset after zooming').toBeLessThan(0.01);

  await drag('right', 120, 60);
  expect(await difference(page, start, await shot()), 'panning changes the picture').toBeGreaterThan(0.02);
  await page.getByRole('button', { name: 'Return to Neutral View' }).click();
  expect(await difference(page, start, await shot()), 'reset after panning').toBeLessThan(0.01);
  expect(errors, 'page errors').toEqual([]);
});

// T058 (b), NFR-6: the viewer draws only while something changes. Draw calls are counted inside the page: none while the viewer is
// idle, some while the camera moves (and while damping settles), none again once it has settled, and one more burst after a resize.
test('the viewer stops drawing when idle and draws again when the camera moves or the window resizes', async ({ page }) => {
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
  await go(page, `/3dviewer/${viewerModelId}`);
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeAttached();
  await expect(page.getByText('Loading model...')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Return to Neutral View' })).toBeEnabled();
  const draws = () => page.evaluate(() => window.__draws);
  const idleFor = async (ms) => { const before = await draws(); await page.waitForTimeout(ms); return (await draws()) - before; };
  // Damping keeps the camera moving for a while after the last input (longer on a slow software renderer): wait until drawing stops.
  const settled = async (label) => {
    const deadline = Date.now() + 10000;
    while (await idleFor(700) !== 0) expect(Date.now(), `${label}: drawing never stopped`).toBeLessThan(deadline);
  };

  await settled('after the model loaded');
  expect(await idleFor(1000), 'draw calls while idle').toBe(0);

  const box = await canvas.boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const before = await draws();
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(cx + i * 12, cy + i * 3); await page.waitForTimeout(16); }
  await page.mouse.up();
  expect((await draws()) - before, 'draw calls while the camera moves').toBeGreaterThan(0);
  const coast = await idleFor(1000);
  expect(coast, 'damping keeps drawing after the pointer is released').toBeGreaterThan(0);
  await settled('after the camera moved');
  expect(await idleFor(1000), 'draw calls after the camera settles').toBe(0);

  const resized = await draws();
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(500);
  expect((await draws()) - resized, 'draw calls after a resize').toBeGreaterThan(0);
  await settled('after the resize');
  expect(await idleFor(1000), 'draw calls after the resize settles').toBe(0);
});
