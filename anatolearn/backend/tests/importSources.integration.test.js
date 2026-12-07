const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { NodeIO } = require('@gltf-transform/core');
const { KHRTextureTransform, KHRMaterialsEmissiveStrength } = require('@gltf-transform/extensions');
const { harness, pool } = require('./helpers/apiHarness');
const { makeSketchfabGlb } = require('./helpers/makeSketchfabGlb');
const { buildZip } = require('./helpers/zip');
const delivery = require('../src/modules/models/models.delivery');
const storage = require('../src/storage');

// T042 (FR-32, FR-SM-1, NFR-19): models made elsewhere, including the files Sketchfab hands out, are either accepted and usable or
// refused with a message that says what to upload instead. Fixtures are built here in the shape those tools produce.
const stamp = `imp-${Date.now()}`;
let h;
const created = [];
const folders = ['models'];
const snapshot = async () => {
  const files = []; for (const folder of folders) for (const file of await storage.listAssets(folder)) files.push(file.path);
  return { files: files.sort(), rows: (await pool.query('SELECT count(*)::int n FROM models')).rows[0].n };
};
before(async () => { h = await harness(stamp, ['teacher', 'student']); });
after(async () => {
  await delivery.idle();
  const rows = (await pool.query('SELECT file_path, delivery_path FROM models WHERE title LIKE $1', [`${stamp}%`])).rows;
  await pool.query('DELETE FROM models WHERE title LIKE $1', [`${stamp}%`]);
  for (const row of rows) for (const file of [row.file_path, row.delivery_path]) if (file) await storage.removeAsset(file).catch(() => {});
  await h?.stop(); await pool.end();
});
async function upload(name, bytes, title = `${stamp} ${name}`) {
  const form = new FormData();
  form.append('title', title); form.append('program_id', '1'); form.append('model', new Blob([bytes]), name);
  const res = await fetch(h.base + '/api/models/upload', { method: 'POST', headers: h.users.teacher.auth, body: form });
  let body = null; try { body = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, body };
}
async function accepted(name, bytes) {
  const res = await upload(name, bytes);
  assert.equal(res.status, 201, `${name} should be accepted: ${JSON.stringify(res.body)}`);
  created.push(res.body.id);
  const owner = await fetch(h.base + res.body.file_path, { headers: h.users.teacher.auth });
  assert.equal(owner.status, 200, `${name}: the owner can fetch the stored file`);
  assert.equal(Buffer.compare(Buffer.from(await owner.arrayBuffer()), bytes), 0, `${name}: stored exactly as uploaded`);
  return res.body;
}
async function refused(name, bytes, pattern) {
  const before = await snapshot();
  const res = await upload(name, bytes);
  assert.equal(res.status, 400, `${name} should be refused, got ${res.status} ${JSON.stringify(res.body)?.slice(0, 120)}`);
  assert.match(res.body?.message ?? '', pattern, `${name}: the message says what to do`);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await snapshot(), before, `${name}: nothing was stored`);
}
const OBJ = (extra = '') => `# Exported from an external tool\r\nmtllib femur.mtl\r\no Femur\r\nusemtl bone\r\nv 0.0 0.0 0.0\r\nv 1.0 0.0 0.0\r\nv 0.0 1.0 0.0\r\nvt 0 0\r\nvt 1 0\r\nvt 0 1\r\nvn 0 0 1\r\n${extra}`;
async function embeddedGltf(glb) {
  const io = new NodeIO().registerExtensions([KHRTextureTransform, KHRMaterialsEmissiveStrength]);
  const { json, resources } = await io.writeJSON(await io.readBinary(glb));
  for (const list of [json.buffers || [], json.images || []]) for (const item of list) if (item.uri && resources[item.uri]) item.uri = `data:application/octet-stream;base64,${Buffer.from(resources[item.uri]).toString('base64')}`;
  return json;
}

test('a Sketchfab-style GLB is accepted, stored as exported, kept viewable and gets a compressed copy that keeps its look', async () => {
  const glb = await makeSketchfabGlb({ segments: 120 });
  const model = await accepted('Femur (left) - by Anatomy Dept. v2.glb', glb);
  assert.equal(model.title, `${stamp} Femur (left) - by Anatomy Dept. v2.glb`);
  await delivery.idle();
  const row = (await pool.query('SELECT file_path, delivery_path, delivery_format, delivery_size FROM models WHERE id = $1', [model.id])).rows[0];
  assert.ok(row.delivery_path, 'a compressed delivery copy was recorded');
  assert.ok(Number(row.delivery_size) < glb.length, 'and it is smaller than the original');
  const copy = await fetch(h.base + row.delivery_path, { headers: h.users.teacher.auth });
  assert.equal(copy.status, 200, 'the delivery copy can be fetched');
  const bytes = Buffer.from(await copy.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString(), 'glTF');
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  assert.equal(json.meshes.length >= 1 && json.nodes.length >= 4, true, 'the node tree (scaled and rotated root) is kept');
  assert.ok(json.images?.length === 1 && json.materials[0].pbrMetallicRoughness.baseColorTexture, 'the embedded texture and its material are kept');
  assert.ok(json.nodes.some((node) => node.rotation), 'the rotated root keeps its rotation');
  const original = await fetch(h.base + model.file_path, { headers: h.users.teacher.auth });
  assert.equal(Buffer.compare(Buffer.from(await original.arrayBuffer()), glb), 0, 'the original is kept for downloads');
  await accepted('SCENE.GLB', await makeSketchfabGlb());   // an upper-case extension from a Windows export
});

test('OBJ files as external tools write them are accepted: CRLF lines, texture coordinates, material reference, relative indices', async () => {
  await accepted('femur.obj', Buffer.from(OBJ('f 1/1/1 2/2/1 3/3/1\r\n')));
  await accepted('relative.obj', Buffer.from(OBJ('f -3/-3/-1 -2/-2/-1 -1/-1/-1\r\n')));
});

test('a self-contained glTF is accepted, with or without a byte order mark', async () => {
  const json = await embeddedGltf(await makeSketchfabGlb());
  const text = Buffer.from(JSON.stringify(json));
  await accepted('embedded.gltf', text);
  await accepted('windows.gltf', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text]));
});

test('a USDZ package is accepted', async () => {
  await accepted('model.usdz', buildZip([{ name: 'model.usda', data: '#usda 1.0\n(\n defaultPrim = "Root"\n)\ndef Xform "Root" {}\n', method: 'store' }]));
});

test('files Sketchfab and other tools hand out that cannot be uploaded are refused with what to upload instead', async () => {
  const glb = await makeSketchfabGlb();
  const bundle = buildZip([{ name: 'scene.gltf', data: '{}', method: 'store' }, { name: 'scene.bin', data: Buffer.alloc(16), method: 'store' }, { name: 'textures/base.png', data: Buffer.alloc(16), method: 'store' }]);
  await refused('model.zip', bundle, /zip/i);
  await refused('model.zip', bundle, /GLB/);
  const external = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'scene.bin', byteLength: 16 }], images: [{ uri: 'textures/base.png' }] });
  await refused('scene.gltf', Buffer.from(external), /embedded|GLB/);
  for (const name of ['model.fbx', 'model.blend', 'model.dae', 'model.stl', 'model.ply', 'model.3ds', 'model.step']) await refused(name, Buffer.from('binary'), /GLB/);
  await refused('model.uasset', Buffer.from('binary'), /GLB/);
  await refused('old.gltf', Buffer.from(JSON.stringify({ asset: { version: '1.0' } })), /glTF 2\.0/);
  await refused('really-gltf.glb', Buffer.from(external), /GLB/);
  await refused('really-a-zip.glb', bundle, /GLB/);
  await refused('truncated.glb', glb.subarray(0, glb.length - 10), /GLB/);
});
