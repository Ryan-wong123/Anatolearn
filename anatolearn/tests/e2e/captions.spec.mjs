import { test, expect } from '@playwright/test';
import { copyFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cleanup, createUser, go, newStamp, pool, signIn } from './helpers.mjs';

// T017 (FR-35a, NFR-9a): a video's WebVTT captions reach the browser's own player: the track is attached with the English
// label, selected by default, its cues load, and the cue for the current time is active, which is what the native controls
// draw. A video without captions has no track. Run in each browser with E2E_BROWSER=chromium|firefox|webkit.
const publicDir = join(tmpdir(), 'anatolearn-e2e-public');
const stamp = newStamp('cap');
const cueText = `Biceps flexes the elbow ${stamp}`, laterCue = `Triceps extends it ${stamp}`;
let student; const ids = {};

test.beforeAll(async () => {
  student = await createUser(stamp, 'student', 'Student');
  for (const folder of ['videos', 'captions']) mkdirSync(join(publicDir, folder), { recursive: true });
  const video = `/videos/${stamp}.webm`, captions = `/captions/${stamp}.vtt`;
  copyFileSync(fileURLToPath(new URL('../fixtures/clip.webm', import.meta.url)), join(publicDir, video));
  writeFileSync(join(publicDir, captions), `WEBVTT\n\n00:00.000 --> 00:01.500\n${cueText}\n\n00:01.500 --> 00:03.000\n${laterCue}\n`);
  const add = async (label, captionPath) => (await pool.query('INSERT INTO videos(title,video_path,captions_path,is_published,program_id) VALUES($1,$2,$3,true,1) RETURNING id', [`${label} ${stamp}`, video, captionPath])).rows[0].id;
  ids.captioned = await add('Captioned', captions);
  ids.plain = await add('Plain', null);
});
test.afterAll(async () => {
  await pool.query('DELETE FROM videos WHERE title LIKE $1', [`%${stamp}`]);
  await cleanup(stamp);
  for (const file of [`videos/${stamp}.webm`, `captions/${stamp}.vtt`]) rmSync(join(publicDir, file), { force: true });
});

test('captions are attached, selected and show the right cue at the right time', async ({ page, browserName }) => {
  const errors = [], captionResponses = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => { if (new URL(response.url()).pathname.startsWith('/captions/')) captionResponses.push(response); });
  await signIn(page, student);
  await go(page, `/videos/${ids.captioned}`);
  const video = page.locator('video').first();
  await expect(video).toBeAttached();
  await expect(video).toHaveAttribute('controls', '');   // the native player controls, which hold the caption menu
  const track = video.locator('track');
  await expect(track).toHaveAttribute('kind', 'captions');
  await expect(track).toHaveAttribute('srclang', 'en');
  await expect(track).toHaveAttribute('label', 'English captions');

  // Chromium and Firefox switch a default track on at once. WebKit follows the viewer's own caption preference (Safari's
  // "Automatic" shows captions only when the system setting asks for them), so the track stays off until it is chosen in the
  // player's caption menu, which sets the track to "showing", as done here. Either way the controls offer the track.
  if (browserName === 'webkit') {
    await expect.poll(() => video.evaluate((v) => v.textTracks.length)).toBe(1);
    await video.evaluate((v) => { v.textTracks[0].mode = 'showing'; });
  }
  await expect.poll(() => captionResponses.length).toBeGreaterThan(0);
  expect(captionResponses[0].status()).toBe(200);
  expect(captionResponses[0].headers()['content-type']).toMatch(/text\/vtt/);

  const state = () => video.evaluate((v) => { const t = v.textTracks[0]; return t && { kind: t.kind, label: t.label, mode: t.mode, cues: t.cues ? t.cues.length : -1 }; });
  await expect.poll(state, { timeout: 15_000 }).toMatchObject({ kind: 'captions', label: 'English captions', mode: 'showing', cues: 2 });

  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
  const activeAt = (time) => video.evaluate((v, at) => new Promise((resolve) => {
    v.pause(); v.currentTime = at;
    const done = () => resolve([...v.textTracks[0].activeCues].map((cue) => cue.text));
    v.addEventListener('seeked', () => setTimeout(done, 200), { once: true });
  }), time);
  expect(await activeAt(0.5), `${browserName}: first cue`).toEqual([cueText]);
  expect(await activeAt(2.2), `${browserName}: second cue`).toEqual([laterCue]);
  expect(errors).toEqual([]);
});

test('a video without captions has no caption track', async ({ page }) => {
  await signIn(page, student);
  await go(page, `/videos/${ids.plain}`);
  const video = page.locator('video').first();
  await expect(video).toBeAttached();
  await expect(video.locator('track')).toHaveCount(0);
  expect(await video.evaluate((v) => v.textTracks.length)).toBe(0);
});
