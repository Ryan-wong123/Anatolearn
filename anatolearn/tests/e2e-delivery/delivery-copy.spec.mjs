import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, createUser, newStamp, pool, signIn } from '../e2e/helpers.mjs';

// T029 in a real browser: the viewer loads the compressed delivery copy (decoded with Meshopt) instead of the original, and falls
// back to the original when the copy cannot be loaded. Meshopt is WebAssembly; the nginx policy needs 'wasm-unsafe-eval' for it.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeGlb } = backend('./tests/helpers/makeGlb.js');
const { optimizeGlb } = backend('./src/modelOptimizer.js');
const publicDir = process.env.DELIVERY_E2E_PUBLIC_DIR;
const stamp = newStamp('dlv');
let student; const models = {};

async function addModel(label, copyBytes) {
  const original = await makeGlb(60);
  const dir = join(publicDir, 'models', 'anatomy'); mkdirSync(dir, { recursive: true });
  const file = `/models/anatomy/${stamp}-${label}.glb`, copy = `/models/anatomy/${stamp}-${label}.delivery.glb`;
  writeFileSync(join(publicDir, file), original);
  writeFileSync(join(publicDir, copy), copyBytes ?? (await optimizeGlb(original)).bytes);
  const id = (await pool.query(`INSERT INTO models(title,file_path,delivery_path,delivery_format,is_published,program_id,file_size,delivery_size)
    VALUES($1,$2,$3,'glb-meshopt',true,1,$4,$5) RETURNING id`, [`${label} ${stamp}`, file, copy, original.length, 1000])).rows[0].id;
  models[label] = { id, file, copy };
}
test.beforeAll(async () => {
  student = await createUser(stamp, 'student', 'Student');
  await addModel('good');
  await addModel('broken', Buffer.from('this is not a glb file'));
});
test.afterAll(async () => { await pool.query('DELETE FROM quizzes WHERE title LIKE $1', [`%${stamp}`]); await cleanup(stamp); await pool.end(); rmSync(publicDir, { recursive: true, force: true }); });

async function open(page, model) {
  const responses = [];
  page.on('response', (response) => { const { pathname } = new URL(response.url()); if (pathname.endsWith('.glb')) responses.push({ url: pathname, status: response.status() }); });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await signIn(page, student);
  await page.goto(`/3dviewer/${model.id}`);
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect(page.getByText('Loading model...')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  return { responses, errors };
}

test('the viewer loads the compressed copy and never fetches the original', async ({ page }) => {
  const { responses, errors } = await open(page, models.good);
  expect(responses.map((r) => r.url)).toContain(models.good.copy);
  expect(responses.find((r) => r.url === models.good.copy).status).toBe(200);
  expect(responses.map((r) => r.url), 'original not requested').not.toContain(models.good.file);
  expect(errors).toEqual([]);
});

test('a copy that cannot be decoded falls back to the original and the model still shows', async ({ page }) => {
  const { responses } = await open(page, models.broken);
  const urls = responses.map((r) => r.url);
  expect(urls).toContain(models.broken.copy);
  expect(urls).toContain(models.broken.file);
  expect(urls.indexOf(models.broken.copy)).toBeLessThan(urls.indexOf(models.broken.file));
});

// Saved annotations store a 3D position and the index of the mesh they sit on. A teacher places one on the original, then the
// model gains a compressed copy: the label must still be at the same place (same pixel selects it) and keep its mesh.
test('a label placed on the original is still found at the same spot on the compressed copy', async ({ page }) => {
  const teacher = await createUser(stamp, 'teacher', 'Teacher');
  const original = await makeGlb(60, 2);   // two meshes, so a mesh-index mix-up would show
  const dir = join(publicDir, 'models', 'anatomy'); mkdirSync(dir, { recursive: true });
  const file = `/models/anatomy/${stamp}-label.glb`, copy = `/models/anatomy/${stamp}-label.delivery.glb`;
  writeFileSync(join(publicDir, file), original);
  const id = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size,owner_id) VALUES($1,$2,true,1,$3,$4) RETURNING id',
    [`label ${stamp}`, file, original.length, teacher.id])).rows[0].id;
  const labelText = `Gland ${stamp}`, detailText = `Secretes saliva ${stamp}`;

  await signIn(page, teacher);
  await page.goto(`/3dviewer/${id}`);
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect(page.getByText('Loading model...')).toHaveCount(0);
  const box = await page.locator('canvas').first().boundingBox();
  const spot = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.5 };
  await page.getByRole('button', { name: 'Add Annotation' }).click();
  await page.mouse.click(spot.x, spot.y);
  await page.getByLabel('Label', { exact: true }).fill(labelText);
  await page.getByLabel('Description', { exact: true }).fill(detailText);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await pool.query('SELECT count(*)::int AS n FROM annotations WHERE model_id=$1', [id])).rows[0].n).toBe(1);
  const saved = (await pool.query('SELECT annotation_data FROM annotations WHERE model_id=$1', [id])).rows[0].annotation_data;
  const data = typeof saved === 'string' ? JSON.parse(saved) : saved;

  // The model now gets its compressed copy.
  writeFileSync(join(publicDir, copy), (await optimizeGlb(original)).bytes);
  await pool.query("UPDATE models SET delivery_path=$1, delivery_format='glb-meshopt', delivery_size=1000 WHERE id=$2", [copy, id]);
  // The annotation list is cached for a short time; the version bump on the model update invalidates it.
  const responses = [];
  page.on('response', (response) => { const { pathname } = new URL(response.url()); if (pathname.endsWith('.glb')) responses.push(pathname); });
  await page.goto(`/3dviewer/${id}`);
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect(page.getByText('Loading model...')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(responses).toContain(copy);
  expect(responses).not.toContain(file);

  const after = (await pool.query('SELECT annotation_data FROM annotations WHERE model_id=$1', [id])).rows[0].annotation_data;
  expect(typeof after === 'string' ? JSON.parse(after) : after, 'the stored label was not rewritten').toEqual(data);
  await expect(page.getByText(detailText), 'details are only shown once the label is selected').toHaveCount(0);
  await page.mouse.click(spot.x, spot.y);   // view mode: clicking the label's spot opens its details
  await expect(page.getByText(detailText).first()).toBeVisible();
  expect(data.meshIndex ?? data.mesh_index ?? 0, 'sits on one of the two meshes').toBeLessThan(2);
});

// The quiz 3D question uses the same loader code through its own path: a student starting a quiz with a 3D question on this
// model must get the compressed copy.
test('a quiz 3D question loads the compressed copy for a student', async ({ page }) => {
  const original = await makeGlb(60);
  const dir = join(publicDir, 'models', 'anatomy'); mkdirSync(dir, { recursive: true });
  const file = `/models/anatomy/${stamp}-quiz.glb`, copy = `/models/anatomy/${stamp}-quiz.delivery.glb`;
  writeFileSync(join(publicDir, file), original);
  writeFileSync(join(publicDir, copy), (await optimizeGlb(original)).bytes);
  const modelId = (await pool.query(`INSERT INTO models(title,file_path,delivery_path,delivery_format,is_published,program_id,file_size,delivery_size)
    VALUES($1,$2,$3,'glb-meshopt',true,1,$4,1000) RETURNING id`, [`quiz ${stamp}`, file, copy, original.length])).rows[0].id;
  const annotation = async (label, x) => (await pool.query("INSERT INTO annotations(model_id,annotation_type,label,annotation_data) VALUES($1,'point',$2,$3) RETURNING id",
    [modelId, label, JSON.stringify({ position: { x, y: 0, z: 1 }, view: { x: 0, y: 0, z: 1 } })])).rows[0].id;
  const ids = [await annotation(`Muscle A ${stamp}`, -0.4), await annotation(`Muscle B ${stamp}`, 0.4)];
  const quizId = (await pool.query("INSERT INTO quizzes(program_id,title,is_published) VALUES(1,$1,true) RETURNING id", [`Quiz ${stamp}`])).rows[0].id;
  await pool.query("INSERT INTO quiz_questions(quiz_id,question,format,question_config) VALUES($1,'Match the labels','annotation_matching',$2)",
    [quizId, JSON.stringify({ model_id: modelId, annotation_ids: ids })]);

  const responses = [];
  page.on('response', (response) => { const { pathname } = new URL(response.url()); if (pathname.endsWith('.glb')) responses.push(pathname); });
  await signIn(page, student);
  await page.goto('/quizzes');
  await page.getByText(`Quiz ${stamp}`, { exact: true }).first().locator('xpath=ancestor::div[.//button[normalize-space()="Start Quiz"]][1]').getByRole('button', { name: 'Start Quiz' }).click();
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect.poll(() => responses.length).toBeGreaterThan(0);
  expect(responses).toContain(copy);
  expect(responses).not.toContain(file);
  await expect(page.getByText(/could not be loaded|Could not render/i)).toHaveCount(0);
});
