import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, go, newStamp, pool, signIn } from './helpers.mjs';

// T042 (FR-32, FR-SM-1, NFR-19): models made in other tools open and draw in the viewer. Fixtures have the shape of Sketchfab and other
// exports: a rotated, scaled root with several textured meshes (original and compressed copy), a glTF with a byte order mark, and an OBJ
// with relative face indices. "Draws" means the canvas holds pixels that differ from its background, not just that nothing failed.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeSketchfabGlb } = backend('./tests/helpers/makeSketchfabGlb.js');
const { optimizeGlb } = backend('./src/modelOptimizer.js');
const { NodeIO } = backend('@gltf-transform/core');
const { KHRTextureTransform, KHRMaterialsEmissiveStrength } = backend('@gltf-transform/extensions');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('imp');
const models = {}; let student;

async function addModel(label, ext, bytes, copy) {
  mkdirSync(join(publicDir, 'models', 'anatomy'), { recursive: true });
  const file = `/models/anatomy/${stamp}-${label}.${ext}`, deliveryPath = copy ? `/models/anatomy/${stamp}-${label}.delivery.glb` : null;
  writeFileSync(join(publicDir, file), bytes);
  if (copy) writeFileSync(join(publicDir, deliveryPath), copy);
  const id = (await pool.query(`INSERT INTO models(title,file_path,delivery_path,delivery_format,delivery_size,is_published,program_id,file_size)
    VALUES($1,$2,$3,$4,$5,true,1,$6) RETURNING id`, [`${label} ${stamp}`, file, deliveryPath, copy ? 'glb-meshopt' : null, copy ? copy.length : 0, bytes.length])).rows[0].id;
  models[label] = { id, files: [file, deliveryPath].filter(Boolean) };
}
test.beforeAll(async () => {
  student = await createUser(stamp, 'student', 'Student');
  const glb = await makeSketchfabGlb({ segments: 60 });
  await addModel('sketchfab-original', 'glb', glb);
  await addModel('sketchfab-compressed', 'glb', glb, (await optimizeGlb(glb)).bytes);
  const io = new NodeIO().registerExtensions([KHRTextureTransform, KHRMaterialsEmissiveStrength]);
  const { json, resources } = await io.writeJSON(await io.readBinary(await makeSketchfabGlb()));
  for (const list of [json.buffers || [], json.images || []]) for (const item of list) if (item.uri && resources[item.uri]) item.uri = `data:application/octet-stream;base64,${Buffer.from(resources[item.uri]).toString('base64')}`;
  await addModel('windows-gltf', 'gltf', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(json))]));
  await addModel('relative-obj', 'obj', Buffer.from('# external tool\r\nmtllib none.mtl\r\no Plate\r\nusemtl bone\r\nv -1 -1 0\r\nv 1 -1 0\r\nv 1 1 0\r\nv -1 1 0\r\nvt 0 0\r\nvt 1 0\r\nvt 1 1\r\nvt 0 1\r\nvn 0 0 1\r\nf -4/-4/-1 -3/-3/-1 -2/-2/-1\r\nf -4/-4/-1 -2/-2/-1 -1/-1/-1\r\n'));
});
test.afterAll(async () => {
  await cleanup(stamp);
  for (const { files } of Object.values(models)) for (const file of files) rmSync(join(publicDir, file), { force: true });
});

// Fraction of the canvas that differs from its own corner colour, worked out in the page from a screenshot of the canvas.
async function drawnFraction(page) {
  const png = (await page.locator('canvas').first().screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data, [r, g, b] = pixels;
    let different = 0;
    for (let i = 0; i < pixels.length; i += 4) if (Math.abs(pixels[i] - r) > 12 || Math.abs(pixels[i + 1] - g) > 12 || Math.abs(pixels[i + 2] - b) > 12) different += 1;
    return different / (pixels.length / 4);
  }, png);
}

for (const [label, note] of [['sketchfab-original', 'a Sketchfab-style GLB (rotated, scaled root, textured meshes)'], ['sketchfab-compressed', 'the same model through its compressed delivery copy'],
  ['windows-gltf', 'a self-contained glTF saved with a byte order mark'], ['relative-obj', 'an OBJ whose faces use relative indices']]) {
  test(`the viewer draws ${note}`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) errors.push(`${message.text()} @ ${message.location().url}`); });
    await signIn(page, student);
    await go(page, `/3dviewer/${models[label].id}`);
    await expect(page.locator('canvas').first()).toBeAttached();
    await expect(page.getByText('Loading model...')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect.poll(() => drawnFraction(page), { message: `${label}: the canvas shows the model`, timeout: 15_000 }).toBeGreaterThan(0.005);
    expect(errors, 'console and page errors').toEqual([]);
  });
}
