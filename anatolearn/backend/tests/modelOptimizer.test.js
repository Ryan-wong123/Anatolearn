const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
const { MeshoptDecoder } = require('meshoptimizer');
const optimizer = require('../src/modelOptimizer');
const { makeGlb } = require('./helpers/makeGlb');

test('a mesh-heavy GLB gets a much smaller delivery copy that still decodes to the same triangles', async () => {
  const original = await makeGlb(200);
  const result = await optimizer.optimizeInWorker(original);
  assert.ok(result, 'a copy was made');
  assert.equal(result.originalSize, original.length);
  assert.equal(result.format, 'glb-meshopt');
  assert.ok(result.deliverySize < original.length * 0.5, `expected under half the size, got ${result.deliverySize} of ${original.length}`);
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const roundTrip = await io.readBinary(new Uint8Array(result.bytes));
  const before = await io.readBinary(new Uint8Array(original));
  const indices = (doc) => doc.getRoot().listMeshes()[0].listPrimitives()[0].getIndices().getCount();
  assert.equal(indices(roundTrip), indices(before), 'same triangle count');
  assert.ok(roundTrip.getRoot().listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression'));
  assert.equal(original.subarray(0, 4).toString('ascii'), 'glTF', 'the original input is untouched');
});

test('a model that does not shrink by 5% or is not valid gets no copy and never throws', async () => {
  assert.equal(await optimizer.optimizeInWorker(Buffer.from('not a glb at all')), null);
  const tiny = await makeGlb(2);
  assert.equal(await optimizer.optimizeInWorker(tiny), null, 'metadata-dominated file is not worth a copy');
});

test('only GLB files within the size cap are optimised, and it can be switched off', () => {
  const mb = 1024 * 1024;
  assert.equal(optimizer.canOptimize('/models/anatomy/a.glb', 10 * mb, {}), true);
  assert.equal(optimizer.canOptimize('/models/anatomy/a.GLB', 10 * mb, {}), true);
  for (const other of ['a.obj', 'a.stl', 'a.gltf', 'a.usdz', 'a.fbx']) assert.equal(optimizer.canOptimize(`/models/anatomy/${other}`, mb, {}), false, other);
  assert.equal(optimizer.canOptimize('/models/anatomy/a.glb', 101 * mb, {}), false, 'default cap is 100 MB');
  assert.equal(optimizer.canOptimize('/models/anatomy/a.glb', 101 * mb, { MODEL_OPTIMIZE_MAX_MB: '200' }), true);
  assert.equal(optimizer.canOptimize('/models/anatomy/a.glb', mb, { MODEL_OPTIMIZE: 'false' }), false);
  assert.equal(optimizer.canOptimize('/models/anatomy/a.glb', 0, {}), false);
  assert.equal(optimizer.deliveryPathFor('/models/anatomy/model-1.glb'), '/models/anatomy/model-1.delivery.glb');
});

test('a model made of several meshes keeps the same meshes in the same order (annotations refer to meshes by position)', async () => {
  const original = await makeGlb(80, 3);
  const result = await optimizer.optimizeInWorker(original);
  assert.ok(result, 'a copy was made');
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const layout = (doc) => { const out = []; doc.getRoot().listScenes()[0].traverse((n) => { for (const p of n.getMesh()?.listPrimitives() || []) out.push([p.getIndices().getCount() / 3, ...n.getTranslation()]); }); return out; };
  const before = layout(await io.readBinary(new Uint8Array(original))), after = layout(await io.readBinary(new Uint8Array(result.bytes)));
  assert.equal(after.length, 3);
  assert.deepEqual(after, before, 'triangle counts and node placement unchanged, in order');
});
