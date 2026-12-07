const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeIO } = require('@gltf-transform/core');
const { makeGlb } = require('./helpers/makeGlb');
const { embedLabels } = require('../src/glbLabels');

// FR-48: labels are written into a GLB's JSON `extras`; the binary chunk, names and existing extras are untouched.
const labels = [
  { id: 1, annotation_type: 'point', label: 'Greater trochanter', description: 'Gluteus medius', color: '#f00', annotation_data: { position: { x: 1, y: 2, z: 3 } } },
  { id: 2, annotation_type: 'region_fill', label: 'Shaft', description: null, color: null, annotation_data: { projectedMask: { meshIndex: 0, mode: 'fill', cachedGeometry: { big: [1, 2, 3] } } } },
];
const chunks = (bytes) => { const out = []; let at = 12; while (at < bytes.length) { const length = bytes.readUInt32LE(at); out.push({ type: bytes.readUInt32LE(at + 4), data: bytes.subarray(at + 8, at + 8 + length) }); at += 8 + length; } return out; };
async function sample() {
  const io = new NodeIO(); const doc = await io.readBinary(await makeGlb(20));
  doc.getRoot().getAsset().copyright = '(c) test'; doc.getRoot().listScenes()[0].setName('Scene A').setExtras({ course: 'PT101' });
  doc.getRoot().setExtras({ existing: 'kept' });
  return Buffer.from(await io.writeBinary(doc));
}

test('labels are written into the root extras and the file stays a valid GLB', async () => {
  const original = await sample();
  const out = embedLabels(original, { title: 'Femur', labels });
  assert.ok(out && out.length > original.length);
  assert.equal(out.readUInt32LE(8), out.length, 'header length matches');
  assert.equal(out.readUInt32LE(12) % 4, 0, 'JSON chunk is padded to four bytes');
  const root = (await new NodeIO().readBinary(out)).getRoot();
  const extras = root.getExtras();
  assert.equal(extras.existing, 'kept');
  assert.equal(extras.anatolearn.format, 'anatolearn-labels'); assert.equal(extras.anatolearn.model, 'Femur');
  assert.deepEqual(extras.anatolearn.labels.map((l) => [l.id, l.label, l.description, l.color]), [[1, 'Greater trochanter', 'Gluteus medius', '#f00'], [2, 'Shaft', null, null]]);
  assert.deepEqual(extras.anatolearn.labels[0].data.position, { x: 1, y: 2, z: 3 });
  assert.equal(extras.anatolearn.labels[1].data.projectedMask.cachedGeometry, undefined, 'rebuildable mesh copy is left out');
  assert.equal(extras.anatolearn.labels[1].data.projectedMask.meshIndex, 0);
  assert.equal(root.getAsset().copyright, '(c) test'); assert.equal(root.listScenes()[0].getName(), 'Scene A');
  assert.deepEqual(root.listScenes()[0].getExtras(), { course: 'PT101' });
});

test('the binary chunk (geometry and textures) is byte-identical', async () => {
  const original = await sample(); const out = embedLabels(original, { title: 'Femur', labels });
  const before = chunks(original), after = chunks(out);
  assert.equal(before.length, after.length);
  for (let i = 1; i < before.length; i++) { assert.equal(after[i].type, before[i].type); assert.ok(Buffer.compare(after[i].data, before[i].data) === 0, `chunk ${i}`); }
});

test('anything that is not a rewritable GLB is refused so the original is served', async () => {
  const original = await sample();
  for (const bad of [Buffer.from('# an obj file\nv 0 0 0\n'), original.subarray(0, 15), original.subarray(0, original.length - 4), Buffer.concat([original.subarray(0, 4), Buffer.from([1, 0, 0, 0]), original.subarray(8)]), 'text', null]) {
    assert.equal(embedLabels(bad, { title: 'x', labels }), null);
  }
  const brokenJson = Buffer.from(original); brokenJson[20] = 0x7b; brokenJson[21] = 0x7b;   // "{{" is not JSON
  assert.equal(embedLabels(brokenJson, { title: 'x', labels }), null);
});
