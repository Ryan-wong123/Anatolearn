import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, createUser, newStamp, pool, signIn } from '../e2e/helpers.mjs';
import { writeGlb } from './make-glb.mjs';

// SC-006: a standard model (up to 50 MB) is shown within 1 second. This spec measures it and writes a JSON report to
// test-results/performance/model-load.json. It only fails on the target when PERF_ENFORCE=1 (the target also depends on
// the network, which is not defined yet), so by default it reports. Settings (environment):
//   PERF_MODEL_MB       model size in MB (default 50)
//   PERF_NETWORK_MBPS   throttle the download to this many Mbit/s through Chromium (default: no throttling, i.e. localhost)
//   PERF_LATENCY_MS     added round-trip latency when throttling (default 0)
//   PERF_MAX_MS         target in ms (default 1000)
const MODEL_MB = Number(process.env.PERF_MODEL_MB || 50);
const NETWORK_MBPS = Number(process.env.PERF_NETWORK_MBPS || 0);
const LATENCY_MS = Number(process.env.PERF_LATENCY_MS || 0);
const MAX_MS = Number(process.env.PERF_MAX_MS || 1000);
const stamp = newStamp('perf');
let student, modelId, fileBytes;

test.beforeAll(async () => {
  const publicDir = process.env.PERF_PUBLIC_DIR;
  const rel = `/models/anatomy/${stamp}.glb`;
  fileBytes = writeGlb(join(publicDir, rel), MODEL_MB * 1000 * 1000);
  student = await createUser(stamp, 'student', 'Student');
  modelId = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,1,$3) RETURNING id', [`Perf model ${stamp}`, rel, fileBytes])).rows[0].id;
});
test.afterAll(async () => { await cleanup(stamp); await pool.end(); });

async function measure(page) {
  const started = Date.now();
  await page.goto(`/3dviewer/${modelId}`, { waitUntil: 'commit' });
  const navStart = Date.now();
  // "Shown" = the loading notice is gone and a canvas exists; then one animation frame has been painted.
  await page.locator('canvas').first().waitFor({ state: 'attached', timeout: 120_000 });
  await expect(page.getByText('Loading model...')).toHaveCount(0, { timeout: 120_000 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const shownMs = Date.now() - navStart;
  const resource = await page.evaluate(() => {
    const entry = performance.getEntriesByType('resource').find((e) => e.name.includes('.glb'));
    return entry ? { durationMs: Math.round(entry.duration), transferBytes: entry.transferSize, encodedBytes: entry.encodedBodySize, fromCache: entry.transferSize === 0 && entry.encodedBodySize > 0 } : null;
  });
  return { shownMs, resource, wallMs: Date.now() - started };
}

test(`model of ${MODEL_MB} MB is shown (first visit, then repeat visit)`, async ({ page, context }) => {
  if (NETWORK_MBPS > 0) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: LATENCY_MS, downloadThroughput: (NETWORK_MBPS * 1e6) / 8, uploadThroughput: (NETWORK_MBPS * 1e6) / 8 });
  }
  await signIn(page, student);
  await page.goto('/dashboard');
  const first = await measure(page);                       // first visit: nothing cached for this asset
  await page.goto('/dashboard');
  const repeat = await measure(page);                      // repeat visit in the same browser profile
  const report = {
    date: new Date().toISOString(), modelMb: MODEL_MB, fileBytes, network: NETWORK_MBPS > 0 ? `${NETWORK_MBPS} Mbit/s, ${LATENCY_MS} ms` : 'unthrottled (localhost)',
    targetMs: MAX_MS, firstVisit: first, repeatVisit: repeat,
    requiredMbpsForTarget: Math.round(((fileBytes * 8) / (MAX_MS / 1000)) / 1e6),
    meetsTargetFirstVisit: first.shownMs <= MAX_MS,
  };
  mkdirSync('test-results/performance', { recursive: true });
  writeFileSync('test-results/performance/model-load.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (process.env.PERF_ENFORCE === '1') expect(first.shownMs, 'first visit time to shown model').toBeLessThanOrEqual(MAX_MS);
});
