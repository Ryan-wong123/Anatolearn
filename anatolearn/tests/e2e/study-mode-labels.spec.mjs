import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, newStamp, pool, signIn } from './helpers.mjs';

// T013 (FR-10, QG-4): in study-mode Overview each label sits on the left or right of the model. A label whose anchor drifts
// back and forth across the middle of the view while the camera settles must keep its side (StudyModeControls.tsx, the
// hysteresis band), otherwise it jumps from one side to the other every few frames.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeGlb } = backend('./tests/helpers/makeGlb.js');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('stm');
let student, modelId;

test.beforeAll(async () => {
  student = await createUser(stamp, 'student', 'Student');
  mkdirSync(join(publicDir, 'models', 'anatomy'), { recursive: true });
  const file = `/models/anatomy/${stamp}.glb`, glb = await makeGlb(40);
  writeFileSync(join(publicDir, file), glb);
  modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,1,$3) RETURNING id', [`Study ${stamp}`, file, glb.length])).rows[0].id;
  // One anchor in the middle of the front of the model, and one clearly on each side.
  for (const [name, x] of [['Centre', 0], ['Left', -0.6], ['Right', 0.6]]) {
    await pool.query("INSERT INTO annotations(model_id,annotation_type,label,annotation_data) VALUES($1,'point',$2,$3)", [modelId, `${name} ${stamp}`,
      JSON.stringify({ position: { x, y: 0, z: Math.sqrt(1 - x * x) }, view: { x: 0, y: 0, z: 1 } })]);
  }
});
test.afterAll(async () => { await cleanup(stamp); rmSync(join(publicDir, 'models', 'anatomy', `${stamp}.glb`), { force: true }); });

// What the overview currently shows: the label's side (left or right of the view's middle) and the horizontal position of its anchor.
const read = (page) => page.evaluate(() => {
  const view = document.querySelector('canvas').parentElement.getBoundingClientRect(), middle = view.left + view.width / 2;
  const anchors = [...document.querySelectorAll('svg circle')].map((c) => c.getBoundingClientRect().left + c.getBoundingClientRect().width / 2);
  return {
    middle,
    labels: [...document.querySelectorAll('[role="text"][aria-label]')].map((el) => ({ name: el.getAttribute('aria-label'), side: el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2 < middle ? 'left' : 'right' })),
    anchors,
  };
});

test('a label near the middle of the view keeps its side while the camera wiggles across the middle', async ({ page }) => {
  await signIn(page, student);
  await page.goto(`/3dviewer/${modelId}`);
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect(page.getByText('Loading model...')).toHaveCount(0);
  await page.getByRole('button', { name: 'overview', exact: true }).click();
  await expect(page.locator(`[role="text"][aria-label="Centre ${stamp}"]`)).toBeVisible();

  const box = await page.locator('canvas').first().boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const sides = new Map(), anchorX = [];
  const sample = async () => {
    const now = await read(page);
    for (const label of now.labels) sides.set(label.name, [...(sides.get(label.name) || []), label.side]);
    anchorX.push(...now.anchors.map((x) => x - now.middle));
  };
  await sample();
  const first = new Map([...sides].map(([name, list]) => [name, list[0]]));
  expect(first.get(`Left ${stamp}`)).toBe('left');
  expect(first.get(`Right ${stamp}`)).toBe('right');

  // Small drags back and forth swing the middle anchor across the middle line by less than the hysteresis band.
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let round = 0; round < 6; round += 1) {
    for (const dx of [14, -28, 28, -14]) { await page.mouse.move(cx + dx, cy, { steps: 4 }); await page.waitForTimeout(130); await sample(); }
  }
  await page.mouse.up();
  for (let i = 0; i < 12; i += 1) { await page.waitForTimeout(130); await sample(); }   // damping settles

  const centre = sides.get(`Centre ${stamp}`);
  expect(centre?.length, 'the centre label stayed in view').toBeGreaterThan(20);
  expect(anchorX.some((x) => x < 0) && anchorX.some((x) => x > 0), 'the anchors really crossed the middle').toBe(true);
  const flips = (list) => list.filter((side, i) => i > 0 && side !== list[i - 1]).length;
  expect(flips(centre), `centre label sides: ${centre.join('')}`).toBe(0);
  for (const [name, list] of sides) expect(flips(list), name).toBe(0);
});
