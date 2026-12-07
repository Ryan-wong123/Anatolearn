const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');
const storage = require('../src/storage');
const { buildZip, docx } = require('./helpers/zip');
const { makeGlb } = require('./helpers/makeGlb');

// T021 (FR-33, NFR-14, NFR-4): uploads of models, videos and resources are refused for an unsupported format, an oversized file,
// contents that do not match the extension, and hostile archives. Every refusal is a 400 with a message, creates no database
// row and leaves no file behind. Valid files of each kind are accepted first, so the refusals are about the files.
const MB = 1024 * 1024;
const stamp = `upr-${Date.now()}`;
let h;
const folders = ['models', 'videos', 'captions', 'resources'];
const tableOf = { model: 'models', video: 'videos', resource: 'resources' };
const created = { models: [], videos: [], resources: [] };
const snapshot = async () => {
  const files = [];
  for (const folder of folders) for (const file of await storage.listAssets(folder)) files.push(file.path);
  const rows = {};
  for (const table of Object.values(tableOf)) rows[table] = (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
  return { files: files.sort(), rows };
};
after(async () => {
  // Rows by title as well as by id, so a failed run (or a weakened check that let a bad file in) leaves nothing behind.
  for (const table of Object.values(tableOf)) {
    const rows = (await pool.query(`SELECT * FROM ${table} WHERE title LIKE $1`, [`${stamp}%`])).rows;
    for (const row of rows) for (const key of ['file_path', 'video_path', 'captions_path', 'delivery_path']) if (row[key]) extraFiles.add(row[key]);
    await pool.query(`DELETE FROM ${table} WHERE title LIKE $1`, [`${stamp}%`]);
  }
  for (const file of [...extraFiles]) await storage.removeAsset(file).catch(() => {});
  await h?.stop(); await pool.end();
});
const extraFiles = new Set();

async function upload(kind, parts, fields = {}) {
  const form = new FormData();
  form.append('title', `${stamp} ${kind}`); form.append('program_id', '1');
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  for (const part of parts) form.append(part.field, new Blob([part.bytes]), part.name);
  const route = { model: '/api/models/upload', video: '/api/videos/upload', resource: '/api/resources/upload' }[kind];
  const res = await fetch(h.base + route, { method: 'POST', headers: h.users.teacher.auth, body: form });
  let body = null; try { body = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, body };
}
async function accepted(kind, parts, fields) {
  const res = await upload(kind, parts, fields);
  assert.equal(res.status, 201, `${kind} ${parts[0].name} should be accepted: ${JSON.stringify(res.body)}`);
  created[tableOf[kind]].push(res.body.id);
  for (const key of ['file_path', 'video_path', 'captions_path']) if (res.body[key]) extraFiles.add(res.body[key]);
  return res.body;
}
async function refused(kind, parts, fields, pattern) {
  const before = await snapshot();
  const res = await upload(kind, parts, fields);
  assert.equal(res.status, 400, `${kind} ${parts.map((p) => p.name).join('+')} must be refused, got ${res.status} ${JSON.stringify(res.body)?.slice(0, 120)}`);
  assert.ok(res.body?.message, 'a message explains why');
  if (pattern) assert.match(res.body.message, pattern);
  await new Promise((resolve) => setTimeout(resolve, 50));   // the cleanup of the staged temp file runs after the response
  assert.deepEqual(await snapshot(), before, `${parts[0].name}: no row and no stored file left behind`);
}

const glb = (bytes) => ({ field: 'model', name: 'a.glb', bytes });
const png1x1 = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63fcffff3f0005fe02fea7d2e5c60000000049454e44ae426082', 'hex');
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)]);

test('valid files of every kind are accepted (the refusals below are about the files, not the harness)', async () => {
  h = await harness(stamp, ['teacher']);
  await accepted('model', [{ field: 'model', name: 'ok.glb', bytes: await makeGlb(4) }]);
  await accepted('model', [{ field: 'model', name: 'ok.obj', bytes: Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n') }]);
  await accepted('video', [{ field: 'video', name: 'ok.mp4', bytes: mp4 }, { field: 'captions', name: 'ok.vtt', bytes: Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n') }]);
  await accepted('video', [{ field: 'video', name: 'ok.webm', bytes: Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(32)]) }]);
  await accepted('resource', [{ field: 'file', name: 'ok.pdf', bytes: Buffer.from('%PDF-1.4\n%%EOF\n') }], { resource_type: 'pdf' });
  await accepted('resource', [{ field: 'file', name: 'ok.png', bytes: png1x1 }], { resource_type: 'image' });
  await accepted('resource', [{ field: 'file', name: 'ok.docx', bytes: docx() }], { resource_type: 'document' });
});

test('models: unsupported formats and renamed files are refused', async () => {
  for (const name of ['virus.exe', 'notes.txt', 'mesh.fbx', 'mesh.stl', 'archive.zip', 'noextension', 'evil.glb.exe', 'page.html'])
    await refused('model', [{ field: 'model', name, bytes: Buffer.from('v 0 0 0\nf 1 1 1\n') }], {}, /allowed/i);
  await refused('model', [{ field: 'model', name: 'level.uasset', bytes: Buffer.alloc(64) }], {}, /Unreal .uasset .*GLB/);
  await refused('model', [glb(Buffer.from('MZ\u0090\u0000 this is a Windows executable renamed to .glb'))], {}, /Invalid GLB/);
  const good = await makeGlb(4);
  await refused('model', [glb(good.subarray(0, good.length - 10))], {}, /Invalid GLB/);   // truncated: header length disagrees
  const wrongVersion = Buffer.from(good); wrongVersion.writeUInt32LE(1, 4);
  await refused('model', [glb(wrongVersion)], {}, /Invalid GLB/);
});

test('models: broken glTF, OBJ and USDZ contents are refused', async () => {
  const gltf = (doc) => ({ field: 'model', name: 'a.gltf', bytes: Buffer.from(typeof doc === 'string' ? doc : JSON.stringify(doc)) });
  await refused('model', [gltf('{ not json')], {}, /Invalid glTF JSON/);
  await refused('model', [gltf({ asset: { version: '1.0' } })], {}, /glTF 2.0/);
  await refused('model', [gltf({ asset: { version: '2.0' }, buffers: [{ uri: 'http://evil.example/x.bin', byteLength: 1 }] })], {}, /self-contained/);
  await refused('model', [gltf({ asset: { version: '2.0' }, images: [{ uri: '../../etc/passwd' }] })], {}, /self-contained/);
  await refused('model', [{ field: 'model', name: 'a.obj', bytes: Buffer.from('just some text, no geometry') }], {}, /OBJ must contain/);
  await refused('model', [{ field: 'model', name: 'a.usdz', bytes: Buffer.from('this is not a zip container at all, just text') }], {}, /ZIP/);
  await refused('model', [{ field: 'model', name: 'a.usdz', bytes: buildZip([{ name: 'model.usda', data: Buffer.alloc(40 * MB), method: 'deflate' }]) }], {}, /compression method|expands|safe/i);
  await refused('model', [{ field: 'model', name: 'a.usdz', bytes: buildZip([{ name: '../../evil.usda', data: 'x', method: 'store' }]) }], {}, /unsafe file path/);
  await refused('model', [{ field: 'model', name: 'a.usdz', bytes: buildZip([{ name: 'model.usda', data: 'x', method: 'store', flags: 1 }]) }], {}, /Encrypted/);
});

test('videos and captions: wrong contents, wrong formats and bad captions are refused, and a bad caption keeps the video out too', async () => {
  for (const name of ['clip.avi', 'clip.mov', 'clip.exe', 'clip.mp4.exe'])
    await refused('video', [{ field: 'video', name, bytes: mp4 }], {}, /Only .mp4 and .webm/);
  await refused('video', [{ field: 'video', name: 'clip.mp4', bytes: Buffer.from('#!/bin/sh\necho not a video\n') }], {}, /do not match an MP4 or WebM/);
  await refused('video', [{ field: 'video', name: 'clip.webm', bytes: mp4 }], {}, /do not match an MP4 or WebM/);
  await refused('video', [{ field: 'video', name: 'clip.mp4', bytes: Buffer.from('MZ' + 'x'.repeat(40)) }], {}, /do not match/);
  await refused('video', [{ field: 'video', name: 'clip.mp4', bytes: mp4 }, { field: 'captions', name: 'c.srt', bytes: Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nHi\n') }], {}, /Only .vtt/);
  await refused('video', [{ field: 'video', name: 'clip.mp4', bytes: mp4 }, { field: 'captions', name: 'c.vtt', bytes: Buffer.from('not webvtt\n') }], {}, /WEBVTT/);
  await refused('video', [{ field: 'video', name: 'clip.mp4', bytes: mp4 }, { field: 'captions', name: 'c.vtt', bytes: Buffer.from('WEBVTT\n\u0000binary') }], {}, /WEBVTT/);
  await refused('video', [{ field: 'video', name: 'clip.mp4', bytes: mp4 }, { field: 'captions', name: 'c.vtt', bytes: Buffer.concat([Buffer.from('WEBVTT\n'), Buffer.alloc(2 * MB + 10, 97)]) }], {}, /2 MiB/);
  await refused('video', [{ field: 'other', name: 'clip.mp4', bytes: mp4 }], {}, /Unexpected file field/);
});

test('resources: wrong formats, contents that do not match, and hostile documents are refused', async () => {
  for (const name of ['run.exe', 'page.html', 'image.svg', 'script.js', 'archive.zip', 'sheet.xlsx'])
    await refused('resource', [{ field: 'file', name, bytes: Buffer.from('%PDF-1.4') }], { resource_type: 'pdf' }, /Only PDF, DOC\/DOCX/);
  await refused('resource', [{ field: 'file', name: 'a.pdf', bytes: Buffer.from('<html><script>alert(1)</script></html>') }], { resource_type: 'pdf' }, /do not match/);
  await refused('resource', [{ field: 'file', name: 'a.png', bytes: Buffer.from('%PDF-1.4') }], { resource_type: 'image' }, /do not match/);
  await refused('resource', [{ field: 'file', name: 'a.pdf', bytes: png1x1 }], { resource_type: 'pdf' }, /do not match/);
  await refused('resource', [{ field: 'file', name: 'a.pdf', bytes: Buffer.from('%PDF-1.4') }], { resource_type: 'image' }, /do not match/);   // type and file disagree
  await refused('resource', [{ field: 'file', name: 'a.docx', bytes: Buffer.from('plain text in a .docx') }], { resource_type: 'document' }, /do not match/);
  await refused('resource', [{ field: 'file', name: 'a.doc', bytes: Buffer.from('plain text in a .doc') }], { resource_type: 'document' }, /do not match/);
  await refused('resource', [{ field: 'file', name: 'a.docx', bytes: buildZip([{ name: 'readme.txt', data: 'no word parts', method: 'store' }]) }], { resource_type: 'document' }, /do not match/);
  await refused('resource', [{ field: 'file', name: 'a.docx', bytes: buildZip([{ name: '[Content_Types].xml', data: '<x/>', method: 'store' }, { name: 'word/document.xml', data: Buffer.alloc(400 * MB), method: 'deflate' }]) }], { resource_type: 'document' }, /expands|do not match/);
  await refused('resource', [{ field: 'file', name: 'a.docx', bytes: buildZip([{ name: '[Content_Types].xml', data: '<x/>', method: 'store' }, { name: 'word/../../evil.xml', data: 'x', method: 'store' }]) }], { resource_type: 'document' }, /unsafe file path|do not match/);
  await refused('resource', [{ field: 'file', name: 'a.png', bytes: Buffer.from('89504e470d0a1a0a0000000d4948445200002710000027100806000000', 'hex') }], { resource_type: 'image' }, /pixels|valid image|do not match/);
  assert.equal((await upload('resource', [], { resource_type: 'pdf' })).status, 400, 'a file resource without a file is refused');
});

test('oversized files are refused at the limit: models and videos 200 MB, resources 50 MB', async () => {
  const big = (megabytes) => Buffer.alloc(megabytes * MB + 1024, 0);
  await refused('resource', [{ field: 'file', name: 'big.pdf', bytes: Buffer.concat([Buffer.from('%PDF-1.4\n'), big(50)]) }], { resource_type: 'pdf' }, /too large|limit|File/i);
  await refused('model', [{ field: 'model', name: 'big.glb', bytes: big(200) }], {}, /too large|limit|File/i);
  await refused('video', [{ field: 'video', name: 'big.mp4', bytes: Buffer.concat([mp4, big(200)]) }], {}, /too large|limit|File/i);
});
