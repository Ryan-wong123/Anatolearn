import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, go, newStamp, pool, signIn } from './helpers.mjs';

// T054 (SC-004, FR-30, FR-35, FR-36, FR-37, FR-40, FR-44, US5): a teacher, in one session and only through the interface,
// uploads a model, places a label on it, uploads a video, links the video to the label and publishes both. A student of the
// same programme then sees the model, its label and the linked video, and plays it. Nothing is edited in code or the database.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeGlb } = backend('./tests/helpers/makeGlb.js');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('tj');
const modelTitle = `Journey model ${stamp}`, videoTitle = `Journey video ${stamp}`;
const label = `Journey label ${stamp}`, description = `Journey description ${stamp}`;
const users = {};

test.beforeAll(async () => {
  users.teacher = await createUser(stamp, 'teacher', 'Teacher');
  users.student = await createUser(stamp, 'student', 'Student');
});
test.afterAll(async () => {
  const files = (await pool.query('SELECT file_path AS f FROM models WHERE title = $1 UNION SELECT video_path FROM videos WHERE title = $2', [modelTitle, videoTitle])).rows.map((r) => r.f);
  await pool.query('DELETE FROM videos WHERE title = $1', [videoTitle]);
  await cleanup(stamp);
  for (const file of files) rmSync(join(publicDir, file), { force: true });
});

const watch = (page, errors) => {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) errors.push(`${message.text()} @ ${message.location().url}`); });
};
const card = (page, title, buttonName) => page.getByText(title, { exact: true }).first().locator(`xpath=ancestor::*[.//button[normalize-space()="${buttonName}"]][1]`);

test('a teacher publishes a model with a labelled, linked video in one session and a student can use it', async ({ browser }) => {
  const teacherPage = await browser.newPage(), errors = [];
  watch(teacherPage, errors);
  await signIn(teacherPage, users.teacher);

  // 1. Upload the model.
  await go(teacherPage, '/3dviewer');
  await teacherPage.getByRole('button', { name: /Upload/ }).first().click();
  const dialog = teacherPage.getByRole('dialog');
  await dialog.getByLabel('Title', { exact: true }).fill(modelTitle);
  await dialog.getByLabel('Model file').setInputFiles({ name: 'journey.glb', mimeType: 'model/gltf-binary', buffer: await makeGlb(30) });
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(teacherPage.getByRole('heading', { name: modelTitle })).toBeVisible();
  const model = (await pool.query('SELECT id, is_published FROM models WHERE title = $1', [modelTitle])).rows[0];
  expect(model, 'the model exists after the upload').toBeTruthy();
  expect(model.is_published, 'a new model starts unpublished').toBe(false);

  // 2. Place a label on it in the viewer.
  await go(teacherPage, `/3dviewer/${model.id}`);
  await expect(teacherPage.locator('canvas').first()).toBeAttached();
  await expect(teacherPage.getByText('Loading model...')).toHaveCount(0);
  const box = await teacherPage.locator('canvas').first().boundingBox();
  await teacherPage.getByRole('button', { name: 'Add Annotation' }).click();
  await teacherPage.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await teacherPage.getByLabel('Label', { exact: true }).fill(label);
  await teacherPage.getByLabel('Description', { exact: true }).fill(description);
  await teacherPage.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await pool.query('SELECT count(*)::int n FROM annotations WHERE model_id = $1', [model.id])).rows[0].n).toBe(1);

  // 3. Upload the video, then link it to the label.
  await go(teacherPage, '/videos');
  await teacherPage.getByRole('button', { name: /Upload Video/ }).first().click();
  const upload = teacherPage.getByRole('dialog');
  await upload.getByLabel('Title', { exact: true }).fill(videoTitle);
  await expect(upload.getByLabel('Video file')).toHaveAccessibleDescription(/MP4 \(H\.264\) starts playing fastest/);   // T059 advice, read out with the file field
  await upload.getByLabel('Video file').setInputFiles(fileURLToPath(new URL('../fixtures/clip.webm', import.meta.url)));
  await upload.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(teacherPage.getByText(videoTitle, { exact: true })).toBeVisible();
  await card(teacherPage, videoTitle, 'Edit').getByRole('button', { name: 'Edit', exact: true }).click();
  await teacherPage.getByLabel('Linked Annotation').selectOption({ label: `${modelTitle} — ${label}` });
  await teacherPage.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await pool.query('SELECT annotation_id FROM videos WHERE title = $1', [videoTitle])).rows[0]?.annotation_id).toBeTruthy();

  // 4. Publish both. Before this the student must see neither.
  const studentPage = await browser.newPage();
  watch(studentPage, errors);
  await signIn(studentPage, users.student);
  await go(studentPage, '/3dviewer');
  await studentPage.waitForLoadState('networkidle');
  await expect(studentPage.getByRole('heading', { name: modelTitle }), 'unpublished: not in the student gallery').toHaveCount(0);
  const status = async (path) => (await studentPage.request.get(path)).status();   // the page's own session, no console noise
  expect(await status(`/api/models/${model.id}`), 'unpublished: the student cannot open it').toBe(404);
  await studentPage.getByRole('link', { name: 'Videos' }).click();
  await studentPage.waitForLoadState('networkidle');
  await expect(studentPage.getByText(videoTitle, { exact: true }), 'unpublished: not in the student video list').toHaveCount(0);

  await card(teacherPage, videoTitle, 'Publish').getByRole('button', { name: 'Publish', exact: true }).click();
  await expect.poll(async () => (await pool.query('SELECT is_published FROM videos WHERE title = $1', [videoTitle])).rows[0].is_published).toBe(true);
  await go(teacherPage, '/3dviewer');
  await card(teacherPage, modelTitle, 'Publish').getByRole('button', { name: 'Publish', exact: true }).click();
  await expect.poll(async () => (await pool.query('SELECT is_published FROM models WHERE title = $1', [modelTitle])).rows[0].is_published).toBe(true);

  // 5. The student finds the model, selects the label, reads it and plays the linked video.
  await go(studentPage, '/3dviewer');
  await expect(studentPage.getByRole('heading', { name: modelTitle })).toBeVisible();
  await go(studentPage, `/3dviewer/${model.id}`);
  await expect(studentPage.locator('canvas').first()).toBeAttached();
  await expect(studentPage.getByText('Loading model...')).toHaveCount(0);
  await studentPage.getByRole('button', { name: new RegExp(`\\d+\\. ${label}$`) }).click();
  const details = studentPage.getByRole('region', { name: `Annotation details: ${label}` });
  await expect(details.getByText(description)).toBeVisible();
  await details.getByRole('button', { name: `Watch: ${videoTitle}` }).click();
  const player = studentPage.locator(`video[aria-label="${videoTitle}"]`);
  await expect(player).toBeVisible();
  await player.evaluate((v) => { v.muted = true; return v.play(); });
  await expect.poll(() => player.evaluate((v) => v.currentTime), { timeout: 20_000 }).toBeGreaterThan(0.3);
  await expect(studentPage.getByText('This video could not be played.')).toHaveCount(0);

  expect(errors, 'console and page errors').toEqual([]);
});
