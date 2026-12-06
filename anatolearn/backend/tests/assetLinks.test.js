const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.STORAGE_DRIVER = 's3';
process.env.S3_BUCKET = 'link-bucket';
process.env.S3_PREFIX = 'site/';
process.env.AWS_REGION = 'eu-west-1';
process.env.AWS_ACCESS_KEY_ID = 'AKIATESTTESTTESTTEST';
process.env.AWS_SECRET_ACCESS_KEY = 'secret-for-offline-signing-only';
const { linkTtlSeconds, canPresign, checkLinkConfig, MAX_TTL_SECONDS, MIN_TTL_SECONDS } = require('../src/assetLinks');
const storage = require('../src/storage');
const { checkConfig } = require('../src/config');

test('lifetimes: models and captions 120 s, video 900 s by default', () => {
  assert.equal(linkTtlSeconds('/models/anatomy/a.glb', {}), 120);
  assert.equal(linkTtlSeconds('/captions/a.vtt', {}), 120);
  assert.equal(linkTtlSeconds('/videos/v.mp4', {}), 900);
  assert.equal(linkTtlSeconds('/videos/v.WEBM', {}), 900);
});

test('lifetimes: configuration applies but is clamped to the hard limits', () => {
  assert.equal(linkTtlSeconds('/models/a.glb', { ASSET_URL_TTL_SECONDS: '60' }), 60);
  assert.equal(linkTtlSeconds('/videos/v.mp4', { ASSET_VIDEO_URL_TTL_SECONDS: '1800' }), 1800);
  assert.equal(linkTtlSeconds('/models/a.glb', { ASSET_URL_TTL_SECONDS: '999999' }), MAX_TTL_SECONDS);
  assert.equal(linkTtlSeconds('/videos/v.mp4', { ASSET_VIDEO_URL_TTL_SECONDS: '86400' }), MAX_TTL_SECONDS);
  assert.equal(linkTtlSeconds('/models/a.glb', { ASSET_URL_TTL_SECONDS: '1' }), MIN_TTL_SECONDS);
  assert.equal(linkTtlSeconds('/models/a.glb', { ASSET_URL_TTL_SECONDS: '-5' }), MIN_TTL_SECONDS);
  assert.equal(linkTtlSeconds('/models/a.glb', { ASSET_URL_TTL_SECONDS: 'soon' }), 120, 'garbage falls back to the default');
});

test('only models, videos and captions are presigned', () => {
  for (const ok of ['/models/anatomy/a.glb', '/videos/v.mp4', '/captions/c.vtt']) assert.equal(canPresign(ok), true, ok);
  for (const no of ['/thumbnails/model-1.png', '/resources/r.pdf', '/other/x.glb', '/', '']) assert.equal(canPresign(no), false, no);
});

test('configuration check rejects out-of-range or non-numeric lifetimes at startup', () => {
  assert.deepEqual(checkLinkConfig({}), []);
  assert.deepEqual(checkLinkConfig({ ASSET_URL_TTL_SECONDS: '120', ASSET_VIDEO_URL_TTL_SECONDS: '3600' }), []);
  assert.equal(checkLinkConfig({ ASSET_URL_TTL_SECONDS: '5' }).length, 1);
  assert.equal(checkLinkConfig({ ASSET_VIDEO_URL_TTL_SECONDS: '3601' }).length, 1);
  assert.equal(checkLinkConfig({ ASSET_URL_TTL_SECONDS: 'abc', ASSET_VIDEO_URL_TTL_SECONDS: '1.5' }).length, 2);
  const base = { JWT_SECRET: 'x'.repeat(40), DATABASE_URL: 'postgres://x' };
  assert.deepEqual(checkConfig(base).errors, []);
  assert.equal(checkConfig({ ...base, ASSET_URL_TTL_SECONDS: '0' }).errors.length, 1, 'the server refuses to start');
});

test('presigned link: one object, the configured lifetime, no network needed', async () => {
  const before = Date.now();
  const { url, expiresAt } = await storage.presignGet('/models/anatomy/a.glb', { ttlSeconds: 120 });
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:');
  assert.ok(parsed.hostname.startsWith('link-bucket.s3.'), parsed.hostname);
  assert.equal(parsed.pathname, '/site/models/anatomy/a.glb', 'exactly one key, under the configured prefix');
  assert.equal(parsed.searchParams.get('X-Amz-Expires'), '120');
  assert.ok(parsed.searchParams.get('X-Amz-Signature'));
  assert.equal(parsed.searchParams.get('response-content-type'), 'model/gltf-binary');
  assert.equal(parsed.searchParams.get('response-cache-control'), 'private, no-store');
  assert.equal(parsed.searchParams.get('response-content-disposition'), null, 'inline types are not forced to download');
  const expires = Date.parse(expiresAt);
  assert.ok(expires >= before + 119_000 && expires <= Date.now() + 121_000);
});

test('presigned links for different objects differ, and a path cannot climb out of the prefix', async () => {
  const a = await storage.presignGet('/models/a.glb', { ttlSeconds: 60 });
  const b = await storage.presignGet('/models/b.glb', { ttlSeconds: 60 });
  assert.notEqual(new URL(a.url).searchParams.get('X-Amz-Signature'), new URL(b.url).searchParams.get('X-Amz-Signature'));
  // Normalisation removes the dot segments, so the key is still under the prefix; the route also rejects ".." before this point.
  const climbed = await storage.presignGet('/models/../../../secrets/x', { ttlSeconds: 60 });
  assert.equal(new URL(climbed.url).pathname, '/site/secrets/x');
  await assert.rejects(() => storage.presignGet('/', { ttlSeconds: 60 }), /Invalid asset path/);
});
