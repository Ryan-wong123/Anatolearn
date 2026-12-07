import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { copyFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, go, newStamp, pool, signIn } from './helpers.mjs';

// T014 (FR-8 to FR-13, QG-4): for a student and for a teacher, selecting a label shows its description, marks it as the
// selected one, offers the linked video only where one is linked, and plays that video. Console errors are recorded and must be none.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeGlb } = backend('./tests/helpers/makeGlb.js');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('lbl');
const users = {}; let modelId; const text = {};

test.beforeAll(async () => {
  users.student = await createUser(stamp, 'student', 'Student');
  users.teacher = await createUser(stamp, 'teacher', 'Teacher');
  mkdirSync(join(publicDir, 'models', 'anatomy'), { recursive: true }); mkdirSync(join(publicDir, 'videos'), { recursive: true });
  const glb = await makeGlb(30), file = `/models/anatomy/${stamp}.glb`, video = `/videos/${stamp}.webm`;
  writeFileSync(join(publicDir, file), glb);
  copyFileSync(fileURLToPath(new URL('../fixtures/clip.webm', import.meta.url)), join(publicDir, video));
  modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size,owner_id) VALUES($1,$2,true,1,$3,$4) RETURNING id', [`Labels ${stamp}`, file, glb.length, users.teacher.id])).rows[0].id;
  const add = async (name, x, description) => {
    text[name] = { label: `${name} ${stamp}`, description: `${description} ${stamp}` };
    return (await pool.query("INSERT INTO annotations(model_id,annotation_type,label,description,annotation_data) VALUES($1,'point',$2,$3,$4) RETURNING id",
      [modelId, text[name].label, text[name].description, JSON.stringify({ position: { x, y: 0, z: Math.sqrt(1 - x * x) }, view: { x: 0, y: 0, z: 1 } })])).rows[0].id;
  };
  const withVideo = await add('Biceps', -0.4, 'Flexes the elbow');
  await add('Triceps', 0.4, 'Extends the elbow');
  await pool.query('INSERT INTO videos(title,video_path,is_published,program_id,annotation_id,owner_id) VALUES($1,$2,true,1,$3,$4)', [`Clip ${stamp}`, video, withVideo, users.teacher.id]);
});
test.afterAll(async () => {
  await pool.query('DELETE FROM videos WHERE title LIKE $1', [`%${stamp}`]);
  await cleanup(stamp);
  rmSync(join(publicDir, 'models', 'anatomy', `${stamp}.glb`), { force: true }); rmSync(join(publicDir, 'videos', `${stamp}.webm`), { force: true });
});

for (const role of ['student', 'teacher']) {
  test(`${role}: select a label, read its description, see the highlight and play the linked video`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) errors.push(`${message.text()} @ ${message.location().url}`); });
    await signIn(page, users[role]);
    await go(page, `/3dviewer/${modelId}`);
    await expect(page.locator('canvas').first()).toBeAttached();
    await expect(page.getByText('Loading model...')).toHaveCount(0);

    const item = (name) => page.getByRole('button', { name: new RegExp(`\\d+\\. ${text[name].label}$`) });
    await expect(item('Biceps')).toBeVisible();
    await expect(item('Triceps')).toBeVisible();
    await expect(page.getByText(text.Biceps.description), 'nothing is selected yet').toHaveCount(0);

    // Biceps: description, highlight, linked video.
    await item('Biceps').click();
    const details = page.getByRole('region', { name: `Annotation details: ${text.Biceps.label}` });
    await expect(details).toBeVisible();
    await expect(details.getByText(text.Biceps.description)).toBeVisible();
    await expect(item('Biceps')).toHaveAttribute('aria-pressed', 'true');
    await expect(item('Triceps')).toHaveAttribute('aria-pressed', 'false');
    // Only a teacher who manages the model can change the label.
    for (const action of ['Edit', 'Delete', 'Move']) await expect(details.getByRole('button', { name: action, exact: true })).toHaveCount(role === 'teacher' ? 1 : 0);

    await details.getByRole('button', { name: `Watch: Clip ${stamp}` }).click();
    const player = page.locator(`video[aria-label="Clip ${stamp}"]`);
    await expect(player).toBeVisible();
    await expect.poll(() => player.evaluate((v) => ({ ready: v.readyState >= 2, time: v.currentTime })), { timeout: 20_000 }).toMatchObject({ ready: true });
    await player.evaluate((v) => { v.muted = true; return v.play(); });
    await expect.poll(() => player.evaluate((v) => v.currentTime), { timeout: 20_000 }).toBeGreaterThan(0.3);
    await expect(page.getByText('This video could not be played.')).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(player).toHaveCount(0);

    // Triceps: its own description, the highlight moves, and no video is offered.
    await item('Triceps').click();
    const other = page.getByRole('region', { name: `Annotation details: ${text.Triceps.label}` });
    await expect(other.getByText(text.Triceps.description)).toBeVisible();
    await expect(item('Triceps')).toHaveAttribute('aria-pressed', 'true');
    await expect(item('Biceps')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: /^Watch:/ })).toHaveCount(0);

    expect(errors, `${role} console and page errors`).toEqual([]);
  });
}
