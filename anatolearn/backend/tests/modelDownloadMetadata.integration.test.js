const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { NodeIO } = require('@gltf-transform/core');
const { harness, pool } = require('./helpers/apiHarness');
const { makeGlb } = require('./helpers/makeGlb');
const { optimizeGlb } = require('../src/modelOptimizer');
const storage = require('../src/storage');

// T023 and T049 (FR-47, FR-48): what a downloaded model file carries. Everything the file itself holds (names, extras, copyright,
// object names, comments) survives. A GLB with labels also gets them written into its root extras (`extras.anatolearn`); other
// formats cannot hold them and are sent as uploaded. Labels also leave the platform through the annotation export.
const stamp = `dlm-${Date.now()}`;
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
let h; const created = [];
after(async () => {
  for (const id of created) {
    const row = (await pool.query('SELECT file_path, delivery_path FROM models WHERE id = $1', [id])).rows[0];
    await pool.query('DELETE FROM downloads WHERE model_id = $1', [id]); await pool.query('DELETE FROM models WHERE id = $1', [id]);
    for (const file of [row?.file_path, row?.delivery_path]) if (file) await storage.removeAsset(file).catch(() => {});
  }
  await pool.query('DELETE FROM models WHERE title LIKE $1', [`${stamp}%`]);
  await h?.stop(); await pool.end();
});

async function upload(name, bytes) {
  const form = new FormData();
  form.append('title', `${stamp} ${name}`); form.append('program_id', '1');
  form.append('model', new Blob([bytes]), name);
  const res = await fetch(h.base + '/api/models/upload', { method: 'POST', headers: h.users.owner.auth, body: form });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  created.push(body.id);
  await pool.query('UPDATE models SET is_published = true WHERE id = $1', [body.id]);
  assert.equal((await h.call(h.users.owner, 'PATCH', `/api/models/${body.id}/download-permission`, { is_downloadable: true })).status, 200);
  return body;
}
const annotate = async (id, label, description) => {
  const res = await h.call(h.users.owner, 'POST', `/api/models/${id}/annotations`, { annotation_type: 'point', label, description, color: '#ff0000', annotation_data: { position: { x: 0, y: 0, z: 1 }, view: { x: 0, y: 0, z: 1 } } });
  assert.equal(res.status, 201); return res.json();
};
const download = async (user, id) => { const res = await h.call(user, 'GET', `/api/models/${id}/download`); return { res, bytes: Buffer.from(await res.arrayBuffer()) }; };

test('a downloaded GLB keeps its own metadata and carries the labels in its extras; the geometry is untouched', async () => {
  h = await harness(stamp, [['student', 'student'], ['teacher', 'owner'], ['teacher', 'other']]);
  const io = new NodeIO();
  const doc = await io.readBinary(await makeGlb(20));
  doc.getRoot().getAsset().copyright = `(c) ${stamp} Anatomy Dept`;
  doc.getRoot().listScenes()[0].setName(`Scene ${stamp}`).setExtras({ course: `PT101 ${stamp}` });
  doc.getRoot().listNodes()[0].setName(`Femur node ${stamp}`).setExtras({ side: 'left', ref: stamp });
  doc.getRoot().listMeshes()[0].setName(`Femur mesh ${stamp}`);
  const original = Buffer.from(await io.writeBinary(doc));

  const model = await upload('femur.glb', original);
  assert.equal(sha((await download(h.users.student, model.id)).bytes), sha(original), 'control: with no labels the download is the uploaded file');
  const label = `Greater trochanter ${stamp}`, description = `Attachment for gluteus medius ${stamp}`;
  await annotate(model.id, label, description);
  await annotate(model.id, `Lesser trochanter ${stamp}`, `Iliopsoas ${stamp}`);

  const binary = (bytes) => bytes.subarray(20 + bytes.readUInt32LE(12));
  for (const who of ['student', 'owner']) {
    const { res, bytes } = await download(h.users[who], model.id);
    assert.equal(res.status, 200, who);
    assert.match(res.headers.get('content-disposition') || '', /attachment/);
    assert.match(res.headers.get('content-type') || '', /model\/gltf-binary/);
    assert.notEqual(sha(bytes), sha(original), `${who}: labels were written in`);
    assert.ok(Buffer.compare(binary(bytes), binary(original)) === 0, `${who}: geometry and textures are byte-identical`);
    const back = (await io.readBinary(bytes)).getRoot();
    assert.equal(back.getAsset().copyright, `(c) ${stamp} Anatomy Dept`);
    assert.equal(back.listScenes()[0].getName(), `Scene ${stamp}`);
    assert.deepEqual(back.listScenes()[0].getExtras(), { course: `PT101 ${stamp}` });
    assert.equal(back.listNodes()[0].getName(), `Femur node ${stamp}`);
    assert.deepEqual(back.listNodes()[0].getExtras(), { side: 'left', ref: stamp });
    assert.equal(back.listMeshes()[0].getName(), `Femur mesh ${stamp}`);
    const embedded = back.getExtras().anatolearn;
    assert.equal(embedded.format, 'anatolearn-labels');
    assert.deepEqual(embedded.labels.map((l) => l.label), [label, `Lesser trochanter ${stamp}`]);
    assert.equal(embedded.labels[0].description, description);
    assert.equal(embedded.labels[0].color, '#ff0000');
    assert.deepEqual(embedded.labels[0].data.position, { x: 0, y: 0, z: 1 });
  }
  // A label added or removed later shows in the next download (no stale copy).
  const second = (await pool.query('SELECT id FROM annotations WHERE model_id = $1 ORDER BY id DESC LIMIT 1', [model.id])).rows[0].id;
  assert.equal((await h.call(h.users.owner, 'DELETE', `/api/annotations/${second}`)).status, 200);
  const after = (await io.readBinary((await download(h.users.student, model.id)).bytes)).getRoot().getExtras().anatolearn.labels;
  assert.deepEqual(after.map((l) => l.label), [label]);
  await annotate(model.id, `Lesser trochanter ${stamp}`, `Iliopsoas ${stamp}`);
});

test('a model above the embedding size limit is downloaded as uploaded', async () => {
  const original = await makeGlb(30);
  const model = await upload('big.glb', original);
  await annotate(model.id, `Big label ${stamp}`, 'd');
  assert.equal((await download(h.users.student, model.id)).bytes.includes(Buffer.from(`Big label ${stamp}`)), true, 'control: embedded under the default limit');
  process.env.DOWNLOAD_EMBED_MAX_MB = '0.000001';
  try { assert.equal(sha((await download(h.users.student, model.id)).bytes), sha(original), 'over the limit: the original'); }
  finally { delete process.env.DOWNLOAD_EMBED_MAX_MB; }
});

test('with a compressed delivery copy present, the download is still the original', async () => {
  const original = await makeGlb(40);
  const model = await upload('copy.glb', original);
  const optimised = await optimizeGlb(original);
  const copy = `/models/anatomy/${stamp}-copy.delivery.glb`;
  await storage.writeAsset(copy, optimised.bytes);
  await pool.query("UPDATE models SET delivery_path = $1, delivery_format = 'glb-meshopt', delivery_size = $2 WHERE id = $3", [copy, optimised.bytes.length, model.id]);
  const { res, bytes } = await download(h.users.student, model.id);
  assert.equal(res.status, 200);
  assert.equal(sha(bytes), sha(original), 'original bytes');
  assert.notEqual(sha(bytes), sha(optimised.bytes), 'not the compressed copy');
});

test('a downloaded OBJ keeps its object names, groups, comments and material reference', async () => {
  const obj = Buffer.from(`# exported for ${stamp}\nmtllib bone.mtl\no Femur_${stamp}\ng shaft\nusemtl bone\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n`);
  const model = await upload('femur.obj', obj);
  await annotate(model.id, `Obj label ${stamp}`, 'd');   // a format that cannot hold labels is still sent exactly as uploaded
  const { res, bytes } = await download(h.users.student, model.id);
  assert.equal(res.status, 200);
  assert.equal(sha(bytes), sha(obj));
  const text = bytes.toString();
  for (const piece of [`# exported for ${stamp}`, 'mtllib bone.mtl', `o Femur_${stamp}`, 'g shaft', 'usemtl bone']) assert.ok(text.includes(piece), piece);
});

test('labels leave the platform through the annotation export, for teachers who can read the model', async () => {
  const model = (await pool.query('SELECT id FROM models WHERE title = $1', [`${stamp} femur.glb`])).rows[0].id;
  const json = await h.call(h.users.owner, 'GET', `/api/models/${model}/annotations/export`);
  assert.equal(json.status, 200);
  assert.match(json.headers.get('content-disposition'), /annotations\.json/);
  const rows = await json.json();
  assert.deepEqual(rows.map((row) => row.label).sort(), [`Greater trochanter ${stamp}`, `Lesser trochanter ${stamp}`]);
  assert.equal(rows[0].description.includes(stamp), true);
  assert.ok(rows[0].annotation_data.position, 'the 3D position is included');
  assert.equal(rows[0].color, '#ff0000');

  await annotate(model, `=SUM(1,1) ${stamp}`, 'formula');   // spreadsheet formulas in a label must not run when the CSV is opened
  const csv = await (await h.call(h.users.owner, 'GET', `/api/models/${model}/annotations/export?format=csv`)).text();
  assert.match(csv.split('\n')[0], /^id,annotation_type,label,description,color,annotation_data,created_at/);
  assert.ok(csv.includes(`Greater trochanter ${stamp}`));
  assert.ok(csv.includes(`'=SUM(1,1) ${stamp}`), 'the formula is neutralised with a leading quote');
  assert.equal(csv.split('\n').some((line) => /^\d+,point,=/.test(line)), false);

  assert.ok([403, 404].includes((await h.call(h.users.student, 'GET', `/api/models/${model}/annotations/export`)).status), 'students cannot export');
  assert.equal((await h.call(null, 'GET', `/api/models/${model}/annotations/export`)).status, 401);
  await pool.query('UPDATE models SET is_published = false WHERE id = $1', [model]);
  assert.equal((await h.call(h.users.other, 'GET', `/api/models/${model}/annotations/export`)).status, 404, "another teacher cannot export a draft they do not own");
  assert.equal((await h.call(h.users.owner, 'GET', `/api/models/${model}/annotations/export`)).status, 200);
});
