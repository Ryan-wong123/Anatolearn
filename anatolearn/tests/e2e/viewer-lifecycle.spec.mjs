import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, newStamp, pool, signIn } from './helpers.mjs';
import { installProbe } from './probe.mjs';

// T012 (SC-009, QG-4, constitution V): opening and closing the 3D viewer 50 times leaves no WebGL context, canvas, listener,
// observer or animation loop behind. The page is never reloaded: the viewer is opened and closed by in-app navigation.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { makeGlb } = backend('./tests/helpers/makeGlb.js');
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('vlc');
const CYCLES = Number(process.env.VIEWER_CYCLES || 50);
let student, modelId;

test.beforeAll(async () => {
  student = await createUser(stamp, 'student', 'Student');
  mkdirSync(join(publicDir, 'models', 'anatomy'), { recursive: true });
  const file = `/models/anatomy/${stamp}.glb`, glb = await makeGlb(20);
  writeFileSync(join(publicDir, file), glb);
  modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,1,$3) RETURNING id', [`Lifecycle ${stamp}`, file, glb.length])).rows[0].id;
});
test.afterAll(async () => { await cleanup(stamp); rmSync(join(publicDir, 'models', 'anatomy', `${stamp}.glb`), { force: true }); });

const goTo = (page, path) => page.evaluate((to) => { window.history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, path);
const settle = (page) => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 150)));

test(`opening and closing the viewer ${CYCLES} times leaves nothing running`, async ({ page, browserName }) => {
  test.setTimeout(240_000);
  await page.addInitScript(installProbe);
  const errors = [], webkitWarnings = [];
  // WebKit frees a context that was lost on purpose only when it collects garbage, so after many quick cycles it warns that there are
  // "too many active WebGL contexts" and drops the oldest. The viewer has already let go of them (the counts below prove it), so these two
  // warnings are counted and reported, not failed on, for WebKit only.
  const WEBKIT_WEBGL = /too many active WebGL contexts|loseContext: context already lost/;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) (browserName === 'webkit' && WEBKIT_WEBGL.test(message.text()) ? webkitWarnings : errors).push(`${message.text()} @ ${message.location().url}`); });   // the dev server has no favicon
  await signIn(page, student);

  const cycle = async () => {
    await goTo(page, `/3dviewer/${modelId}`);
    await expect(page.locator('canvas').first()).toBeAttached();
    await expect(page.getByText('Loading model...')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__probe().contexts)).toBe(1);
    await goTo(page, '/dashboard');
    await expect(page.locator('canvas')).toHaveCount(0);
    await settle(page);
  };
  for (let i = 0; i < 3; i += 1) await cycle();   // warm-up: module loading and caches settle
  const baseline = await page.evaluate(() => window.__probe());
  expect(baseline.contexts, 'no viewer open').toBe(0);
  for (let i = 0; i < CYCLES; i += 1) await cycle();
  const after = await page.evaluate(() => window.__probe());
  expect(after, `after ${CYCLES} cycles`).toEqual(baseline);

  // The probe must be able to see a running viewer, or the check above proves nothing.
  await goTo(page, `/3dviewer/${modelId}`);
  await expect(page.locator('canvas').first()).toBeAttached();
  const open = await page.evaluate(() => window.__probe());
  expect(open.contexts).toBe(1);
  expect(open.listeners).toBeGreaterThan(baseline.listeners);
  expect(open.frames).toBeGreaterThan(0);
  if (webkitWarnings.length) test.info().annotations.push({ type: 'webkit-webgl-context-warnings', description: `${webkitWarnings.length} warnings over ${CYCLES + 4} openings` });
  expect(errors, 'console and page errors').toEqual([]);
});
