const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { harness, pool } = require('./helpers/apiHarness');
const storage = require('../src/storage');
const { docx } = require('./helpers/zip');

// T040 (FR-49a, FR-49b, FR-49c, FR-23, FR-24, FR-25): a teacher uploads lecture notes, photos and links, assigns each to a programme
// or leaves it shared, and publishes it. Students of a programme see their programme's published materials and the shared ones, and
// can open the file only then. Moving a material to another programme moves it for students at once. Only the owner can manage it.
const stamp = `lib-${Date.now()}`;
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63fcffff3f0005fe02fea7d2e5c60000000049454e44ae426082', 'hex');
let h, owner, other, s1, s2, nurse;
const made = [];
const json = async (res) => { const text = await res.text(); try { return JSON.parse(text); } catch { return text; } };
const title = (name) => `${stamp} ${name}`;
async function material(name, fields, file) {
  const form = new FormData();
  form.append('title', title(name));
  for (const [key, value] of Object.entries(fields)) if (value !== null) form.append(key, value);
  if (file) form.append('file', new Blob([file.bytes]), file.name);
  const res = await fetch(h.base + '/api/resources/upload', { method: 'POST', headers: owner.auth, body: form });
  const row = await json(res);
  assert.equal(res.status, 201, JSON.stringify(row));
  made.push(row);
  return row;
}
const publish = async (row, value = true) => assert.equal((await h.call(owner, 'PATCH', `/api/resources/${row.id}/publish`, { is_published: value })).status, 200);
const seen = async (user) => (await json(await h.call(user, 'GET', '/api/resources'))).filter((row) => row.title.startsWith(stamp)).map((row) => row.title.slice(stamp.length + 1)).sort();
const open = async (user, row) => { const res = await fetch(h.base + row.file_path, { headers: user?.auth }); await res.arrayBuffer(); return res.status; };

before(async () => {
  h = await harness(stamp, [['student', 's1'], ['student', 's2'], ['student', 'nurse'], ['teacher', 'owner'], ['teacher', 'other']]);
  ({ owner, other, s1, s2, nurse } = h.users);
  await pool.query('UPDATE users SET program_id = 2 WHERE id = $1', [s2.id]);
  await pool.query('UPDATE users SET program_id = 4 WHERE id = $1', [nurse.id]);
});
after(async () => {
  const rows = (await pool.query('SELECT file_path, resource_type FROM resources WHERE title LIKE $1', [`${stamp}%`])).rows;
  await pool.query('DELETE FROM resources WHERE title LIKE $1', [`${stamp}%`]);
  for (const row of rows) if (row.resource_type !== 'link') await storage.removeAsset(row.file_path).catch(() => {});
  await h?.stop(); await pool.end();
});

test('notes, photos and links are uploaded per programme and students see their programme plus shared material', async () => {
  const notes = await material('notes PT', { resource_type: 'pdf', program_id: '1' }, { name: 'notes.pdf', bytes: Buffer.from('%PDF-1.4\n%%EOF\n') });
  const photo = await material('photo OT', { resource_type: 'image', program_id: '2' }, { name: 'photo.png', bytes: png });
  const slides = await material('slides shared', { resource_type: 'document', program_id: null }, { name: 'slides.docx', bytes: docx() });
  const link = await material('link nursing', { resource_type: 'link', url: 'https://example.org/anatomy', program_id: '4' });
  assert.deepEqual([notes.program_id, photo.program_id, slides.program_id, link.program_id], [1, 2, null, 4]);
  assert.equal(link.file_path, 'https://example.org/anatomy');
  for (const row of made) assert.equal(row.is_published, false, 'new material starts unpublished');

  // Unpublished: no student sees any of it and no student can open a file; the owner sees all four.
  for (const student of [s1, s2, nurse]) assert.deepEqual(await seen(student), [], 'drafts are hidden');
  assert.deepEqual(await seen(owner), ['link nursing', 'notes PT', 'photo OT', 'slides shared']);
  assert.equal(await open(s1, notes), 404);
  assert.equal((await seen(other)).length, 0, "another teacher does not see this teacher's drafts");

  for (const row of made) await publish(row);
  assert.deepEqual(await seen(s1), ['notes PT', 'slides shared'], 'programme 1 student: own programme and shared');
  assert.deepEqual(await seen(s2), ['photo OT', 'slides shared']);
  assert.deepEqual(await seen(nurse), ['link nursing', 'slides shared']);
  assert.equal(await open(s1, notes), 200, 'own programme file opens');
  assert.equal(await open(s1, slides), 200, 'shared file opens');
  assert.equal(await open(s1, photo), 404, "another programme's file does not open");
  assert.equal(await open(s2, notes), 404);
  assert.equal(await open(null, notes), 401, 'signed out');
  assert.equal(await open(owner, notes), 200);

  // The programme selector in the header is only a display filter: it narrows what a teacher sees and grants a student nothing.
  const programmeName = async (id) => (await pool.query('SELECT name FROM programs WHERE id = $1', [id])).rows[0].name;
  const seenAs = async (user, name) => (await json(await fetch(h.base + '/api/resources', { headers: { ...user.auth, 'X-Program-Name': encodeURIComponent(name) } }))).filter((row) => row.title.startsWith(stamp)).map((row) => row.title.slice(stamp.length + 1)).sort();
  assert.deepEqual(await seenAs(s1, await programmeName(2)), ['slides shared'], "a student selecting another programme still does not see its material");
  assert.deepEqual(await seenAs(owner, await programmeName(1)), ['notes PT', 'slides shared'], 'a teacher selecting a programme sees that programme plus shared');
  assert.deepEqual(await seenAs(owner, await programmeName(2)), ['photo OT', 'slides shared']);

  // Unpublishing hides it again, including the file.
  await publish(notes, false);
  assert.deepEqual(await seen(s1), ['slides shared']);
  assert.equal(await open(s1, notes), 404);
  await publish(notes, true);
});

test('moving a material to another programme, or to all programmes, changes who sees it at once', async () => {
  const row = made.find((m) => m.title.endsWith('notes PT'));
  const move = (program_id) => h.call(owner, 'PATCH', `/api/resources/${row.id}/program`, { program_id });
  assert.equal((await move(2)).status, 200);
  assert.deepEqual(await seen(s1), ['slides shared']); assert.deepEqual(await seen(s2), ['notes PT', 'photo OT', 'slides shared']);
  assert.equal(await open(s1, row), 404); assert.equal(await open(s2, row), 200);
  assert.equal((await move(null)).status, 200);
  assert.deepEqual(await seen(s1), ['notes PT', 'slides shared']); assert.deepEqual(await seen(s2), ['notes PT', 'photo OT', 'slides shared']);
  assert.equal(await open(nurse, row), 200, 'shared: every programme');
  assert.equal((await move(1)).status, 200);
  assert.equal((await move(9999)).status, 400, 'an unknown programme is refused');
  assert.equal((await move('two')).status, 400);
  assert.deepEqual(await seen(s1), ['notes PT', 'slides shared'], 'a refused change leaves the assignment as it was');
  assert.equal(made.length, 4);
});

test('a link can be edited and must be an http or https address; only the owner can change, publish, move or delete a material', async () => {
  const link = made.find((m) => m.title.endsWith('link nursing'));
  const edit = (user, body) => h.call(user, 'PUT', `/api/resources/${link.id}`, body);
  assert.equal((await edit(owner, { title: title('link nursing'), url: 'https://example.org/updated' })).status, 200);
  assert.equal((await pool.query('SELECT file_path FROM resources WHERE id = $1', [link.id])).rows[0].file_path, 'https://example.org/updated');
  assert.equal((await edit(owner, { title: title('link nursing'), url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await edit(owner, { title: title('link nursing'), url: 'ftp://example.org/x' })).status, 400);
  assert.equal((await pool.query('SELECT file_path FROM resources WHERE id = $1', [link.id])).rows[0].file_path, 'https://example.org/updated');
  assert.equal((await edit(owner, { title: '  ', url: 'https://example.org/x' })).status, 400);
  const upload = (body) => fetch(h.base + '/api/resources/upload', { method: 'POST', headers: { ...owner.auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await upload({ title: title('bad link'), resource_type: 'link', url: 'file:///etc/passwd' })).status, 400);

  for (const [method, path, body] of [['PUT', `/api/resources/${link.id}`, { title: 'x', url: 'https://example.org/x' }], ['PATCH', `/api/resources/${link.id}/publish`, { is_published: false }], ['PATCH', `/api/resources/${link.id}/program`, { program_id: 1 }], ['DELETE', `/api/resources/${link.id}`, undefined]]) {
    assert.ok([403, 404].includes((await h.call(other, method, path, body)).status), `another teacher ${method}`);
    assert.equal((await h.call(s1, method, path, body)).status, 403, `student ${method}`);
  }
  const row = (await pool.query('SELECT is_published, program_id, file_path FROM resources WHERE id = $1', [link.id])).rows[0];
  assert.deepEqual(row, { is_published: true, program_id: 4, file_path: 'https://example.org/updated' });

  const file = made.find((m) => m.title.endsWith('photo OT'));
  assert.equal((await h.call(owner, 'DELETE', `/api/resources/${file.id}`)).status, 200);
  assert.equal(await open(owner, file), 404, 'the stored file is gone after the delete');
  assert.deepEqual(await seen(s2), ['slides shared']);
});
