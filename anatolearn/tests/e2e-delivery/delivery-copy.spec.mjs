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
test.afterAll(async () => { await cleanup(stamp); await pool.end(); rmSync(publicDir, { recursive: true, force: true }); });

async function open(page, model) {
  const responses = [];
  page.on('response', (response) => { if (/\.glb(\?|$)/.test(response.url())) responses.push({ url: new URL(response.url()).pathname, status: response.status() }); });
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
