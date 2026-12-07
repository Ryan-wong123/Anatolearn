import { test, expect } from '@playwright/test';
import { cleanup, createUser, newStamp, pool, signIn } from './helpers.mjs';

// T015 (FR-24, FR-49b/c, FR-AC-2, SC-005): a student of each programme sees the published materials of their own programme and
// the shared ones (no programme), and nothing else: not another programme's, not drafts. The programme selector in the header
// is a display choice: switching it shows no other programme's content and the server never takes it into account.
const stamp = newStamp('prg');
const PROGRAMMES = [[1, 'Physiotherapy'], [2, 'Occupational Therapy'], [3, 'Radiography'], [4, 'Nursing']];
const students = {}, ids = { models: {}, resources: {}, videos: {} };
const title = (tag) => `${tag}-${stamp}`;
const tags = [...PROGRAMMES.map(([id]) => `P${id}`), ...PROGRAMMES.map(([id]) => `D${id}`), 'SHARED', 'SHAREDDRAFT'];   // P = published, D = draft
const programmeOf = (tag) => (/^(P|D)(\d)$/.exec(tag) ? Number(tag[1]) : null);
const publishedTag = (tag) => tag.startsWith('P') || tag === 'SHARED';
const visibleFor = (programme) => tags.filter((tag) => publishedTag(tag) && (programmeOf(tag) === null || programmeOf(tag) === programme));

test.beforeAll(async () => {
  for (const [id, name] of PROGRAMMES) {
    students[id] = await createUser(stamp, 'student', `Student${id}`);
    await pool.query('UPDATE users SET program_id = $1 WHERE id = $2', [id, students[id].id]);
    students[id].programme = name;
  }
  for (const tag of tags) {
    const programme = programmeOf(tag), published = publishedTag(tag);
    ids.models[tag] = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,$3,$4,10) RETURNING id', [title(tag), '/models/anatomy/none.glb', published, programme])).rows[0].id;
    ids.resources[tag] = (await pool.query("INSERT INTO resources(title,resource_type,file_path,is_published,program_id,file_size) VALUES($1,'pdf','/resources/none.pdf',$2,$3,10) RETURNING id", [title(tag), published, programme])).rows[0].id;
    ids.videos[tag] = (await pool.query('INSERT INTO videos(title,video_path,is_published,program_id) VALUES($1,$2,$3,$4) RETURNING id', [title(tag), '/videos/none.mp4', published, programme])).rows[0].id;
  }
});
test.afterAll(async () => {
  await pool.query('DELETE FROM videos WHERE title LIKE $1', [`%-${stamp}`]);
  await pool.query('DELETE FROM resources WHERE title LIKE $1', [`%-${stamp}`]);
  await cleanup(stamp);
});

const shown = async (page) => {
  await page.waitForLoadState('networkidle');
  const text = await page.locator('main, #root').first().innerText();
  return tags.filter((tag) => new RegExp(`${title(tag)}(?![a-z0-9])`).test(text));
};

for (const [programme, name] of PROGRAMMES) {
  test(`${name} student sees only own-programme and shared published materials`, async ({ page }) => {
    await signIn(page, students[programme]);
    const expected = visibleFor(programme).sort();

    await page.goto('/3dviewer');
    await expect.poll(async () => (await shown(page)).sort()).toEqual(expected);
    await page.goto('/library');
    await expect.poll(async () => (await shown(page)).sort()).toEqual(expected);
    await page.goto('/videos');
    await expect.poll(async () => (await shown(page)).sort()).toEqual(expected);

    // The API agrees, for lists and for direct requests by id.
    for (const [kind, path] of [['models', '/api/models'], ['resources', '/api/resources'], ['videos', '/api/videos']]) {
      const list = await (await page.request.get(path)).json();
      const items = Array.isArray(list) ? list : list.items;
      expect(items.map((item) => item.title).filter((t) => t.endsWith(stamp)).sort(), `${kind} list`).toEqual(expected.map(title).sort());
      if (kind === 'resources') continue;   // resources have no read-by-id route; they are listed only
      for (const tag of tags) {
        const res = await page.request.get(`${path}/${ids[kind][tag]}`);
        expect(res.status(), `${kind} ${tag}`).toBe(expected.includes(tag) ? 200 : 404);
      }
    }
  });
}

test('changing the programme selector, or asking for another programme in the request, grants nothing', async ({ page }) => {
  const own = 1, expected = visibleFor(own).sort();
  await signIn(page, students[own]);
  await page.goto('/3dviewer');
  await expect.poll(async () => (await shown(page)).sort()).toEqual(expected);
  const selector = page.getByLabel('Selected programme');
  for (const [, name] of PROGRAMMES) {
    await selector.selectOption({ label: name });
    await expect(selector).toHaveValue(name);
    await page.waitForLoadState('networkidle');
    const now = await shown(page);
    expect(now.filter((tag) => !expected.includes(tag)), `shown after choosing ${name}`).toEqual([]);
  }
  await selector.selectOption({ label: 'Nursing' });
  await page.goto('/library');   // a full page load: the choice must not widen what the server returns either
  await page.waitForLoadState('networkidle');
  expect((await shown(page)).filter((tag) => !expected.includes(tag))).toEqual([]);

  for (const query of ['program_id=4', 'program=Nursing', 'programId=4', 'program_id=4&publishedOnly=false', 'publishedOnly=false']) {
    for (const path of ['/api/models', '/api/resources', '/api/videos']) {
      const list = await (await page.request.get(`${path}?${query}`)).json();
      const items = (Array.isArray(list) ? list : list.items).map((item) => item.title).filter((t) => t.endsWith(stamp)).sort();
      expect(items, `${path}?${query}`).toEqual(expected.map(title).sort());
    }
  }
  // The display header the page sends can only narrow the list: any programme name returns a subset, never more than the account's own.
  for (const [, name] of PROGRAMMES) for (const path of ['/api/models', '/api/resources', '/api/videos']) {
    const list = await (await page.request.get(path, { headers: { 'X-Program-Name': encodeURIComponent(name) } })).json();
    const items = (Array.isArray(list) ? list : list.items).map((item) => item.title).filter((t) => t.endsWith(stamp));
    expect(items.filter((t) => !expected.map(title).includes(t)), `${path} with display filter ${name}`).toEqual([]);
    if (name === 'Physiotherapy') expect(items.sort(), 'own programme filter').toEqual(expected.map(title).sort());
    else expect(items, `${name} filter keeps only shared content`).toEqual([title('SHARED')]);
  }
  expect((await page.request.get(`/api/models/${ids.models.P4}?program_id=1`)).status()).toBe(404);
  expect((await page.request.get(`/api/models/${ids.models.P4}`, { headers: { 'X-Program': 'Nursing' } })).status()).toBe(404);
});
