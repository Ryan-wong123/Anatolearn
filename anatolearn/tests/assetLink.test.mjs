import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAssetLinkResolver, LINK_SAFETY_MS } from '../src/api/assetLinkResolver.ts';

const reply = (url, secondsFromNow, nowMs) => ({ url, presigned: true, expires_at: new Date(nowMs + secondsFromNow * 1000).toISOString() });

test('a presigned link is cached and reused while it has comfortable time left', async () => {
  let now = 1_000_000, calls = 0;
  const resolver = createAssetLinkResolver(async (path) => { calls += 1; return reply(`https://bucket.s3.example/${path}?sig=${calls}`, 120, now); }, () => now);
  const first = await resolver.resolve('/models/a.glb');
  assert.equal(first.presigned, true);
  assert.match(first.url, /sig=1$/);
  now += 60_000;
  assert.equal((await resolver.resolve('/models/a.glb')).url, first.url);
  assert.equal(calls, 1);
});

test('a link close to expiry is replaced, never handed out', async () => {
  let now = 0, calls = 0;
  const resolver = createAssetLinkResolver(async () => { calls += 1; return reply(`https://s3.example/x?n=${calls}`, 120, now); }, () => now);
  await resolver.resolve('/videos/v.mp4');
  now += 120_000 - LINK_SAFETY_MS + 1;   // less than the safety margin left
  const next = await resolver.resolve('/videos/v.mp4');
  assert.match(next.url, /n=2$/);
  assert.equal(calls, 2);
});

test('force bypasses the cache (an expired link during playback)', async () => {
  let calls = 0;
  const resolver = createAssetLinkResolver(async () => { calls += 1; return reply(`https://s3.example/x?n=${calls}`, 900, Date.now()); });
  await resolver.resolve('/videos/v.mp4');
  const fresh = await resolver.resolve('/videos/v.mp4', { force: true });
  assert.match(fresh.url, /n=2$/);
});

test('simultaneous requests for one path share one API call', async () => {
  let calls = 0;
  const resolver = createAssetLinkResolver(async () => { calls += 1; await new Promise((r) => setTimeout(r, 10)); return reply('https://s3.example/x', 120, Date.now()); });
  const [a, b, c] = await Promise.all([resolver.resolve('/models/a.glb'), resolver.resolve('/models/a.glb'), resolver.resolve('/models/a.glb')]);
  assert.equal(calls, 1);
  assert.equal(a.url, b.url); assert.equal(b.url, c.url);
});

test('different paths get different links', async () => {
  const resolver = createAssetLinkResolver(async (path) => reply(`https://s3.example${path}`, 120, Date.now()));
  assert.equal((await resolver.resolve('/models/a.glb')).url, 'https://s3.example/models/a.glb');
  assert.equal((await resolver.resolve('/models/b.glb')).url, 'https://s3.example/models/b.glb');
});

test('API paths (local storage, thumbnails) are returned as they are and not cached', async () => {
  let calls = 0;
  const resolver = createAssetLinkResolver(async (path) => { calls += 1; return { url: path, presigned: false, expires_at: null }; });
  const link = await resolver.resolve('/thumbnails/model-1.png');
  assert.deepEqual(link, { url: '/thumbnails/model-1.png', presigned: false, expiresAt: null });
  await resolver.resolve('/thumbnails/model-1.png');
  assert.equal(calls, 2);
});

test('a failed or refused request falls back to the API path, which the backend still checks', async () => {
  const failing = createAssetLinkResolver(async () => { throw new Error('404'); });
  assert.deepEqual(await failing.resolve('/models/a.glb'), { url: '/models/a.glb', presigned: false, expiresAt: null });
  const malformed = createAssetLinkResolver(async () => ({ nonsense: true }));
  assert.equal((await malformed.resolve('/models/a.glb')).url, '/models/a.glb');
  const empty = createAssetLinkResolver(async () => ({ url: '', presigned: true, expires_at: null }));
  assert.equal((await empty.resolve('/models/a.glb')).url, '/models/a.glb');
});

test('a failure is not remembered: the next call asks again', async () => {
  let calls = 0;
  const resolver = createAssetLinkResolver(async () => { calls += 1; if (calls === 1) throw new Error('offline'); return reply('https://s3.example/x', 120, Date.now()); });
  assert.equal((await resolver.resolve('/models/a.glb')).presigned, false);
  assert.equal((await resolver.resolve('/models/a.glb')).presigned, true);
});

test('clear forgets cached links', async () => {
  let calls = 0;
  const resolver = createAssetLinkResolver(async () => { calls += 1; return reply('https://s3.example/x', 120, Date.now()); });
  await resolver.resolve('/models/a.glb'); resolver.clear(); await resolver.resolve('/models/a.glb');
  assert.equal(calls, 2);
});
