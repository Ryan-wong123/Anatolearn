const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

// The real S3 driver against a real S3-compatible server (MinIO), not a stub. Needs S3_TEST_ENDPOINT, S3_TEST_ACCESS_KEY and
// S3_TEST_SECRET_KEY; skipped without them so `npm run test:integration` still runs everywhere. Covers task T045 as far as
// MinIO can: private bucket, presigned links (scope, expiry, tampering), Range, CORS enforcement, list, delete.
const endpoint = process.env.S3_TEST_ENDPOINT;
const skip = endpoint ? false : 'S3_TEST_ENDPOINT is not set';
const BUCKET = `anatolearn-t045-${Date.now()}`;
// MinIO has no per-bucket CORS API (PutBucketCors is 'not implemented'); start it with MINIO_API_CORS_ALLOW_ORIGIN=<this origin>.
// So the CORS test proves origin gating on a real S3 server, not the exact bucket CORS JSON in docs/Deployment.md (needs real S3).
const ORIGIN = 'https://anatolearn.example.test';
if (endpoint) {
  Object.assign(process.env, { STORAGE_DRIVER: 's3', S3_BUCKET: BUCKET, S3_PREFIX: 'site/', AWS_REGION: 'us-east-1', S3_ENDPOINT: endpoint,
    AWS_ACCESS_KEY_ID: process.env.S3_TEST_ACCESS_KEY, AWS_SECRET_ACCESS_KEY: process.env.S3_TEST_SECRET_KEY });
}
const sdk = require('@aws-sdk/client-s3');
const admin = new sdk.S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_TEST_ACCESS_KEY || 'x', secretAccessKey: process.env.S3_TEST_SECRET_KEY || 'x' } });
const storage = require('../src/storage');
const bytes = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));

before(async () => {
  if (skip) return;
  await admin.send(new sdk.CreateBucketCommand({ Bucket: BUCKET }));
  await storage.writeAsset('/models/m.glb', bytes);
  await storage.writeAsset('/models/other.glb', Buffer.from('other'));
  await storage.writeAsset('/videos/v.mp4', bytes);
});
after(async () => {
  if (skip) return;
  for (const page of [await admin.send(new sdk.ListObjectsV2Command({ Bucket: BUCKET }))]) {
    for (const o of page.Contents || []) await admin.send(new sdk.DeleteObjectCommand({ Bucket: BUCKET, Key: o.Key }));
  }
  await admin.send(new sdk.DeleteBucketCommand({ Bucket: BUCKET })).catch(() => {});
});

const fetchUrl = (url, headers = {}) => fetch(url, { headers });

test('write, stat, list and remove work against a real bucket under the prefix', { skip }, async () => {
  assert.equal(await storage.statAsset('/models/m.glb'), bytes.length);
  assert.equal(await storage.statAsset('/models/nope.glb'), null);
  const listed = (await storage.listAssets('models')).map((f) => f.path).sort();
  assert.deepEqual(listed, ['/models/m.glb', '/models/other.glb']);
  await storage.writeAsset('/models/tmp.glb', Buffer.from('x'));
  await storage.removeAsset('/models/tmp.glb');
  assert.equal(await storage.statAsset('/models/tmp.glb'), null);
});

test('the bucket is private: no anonymous read by key, listing or bucket path', { skip }, async () => {
  for (const url of [`${endpoint}/${BUCKET}/site/models/m.glb`, `${endpoint}/${BUCKET}/`, `${endpoint}/${BUCKET}/site/videos/v.mp4`]) {
    const res = await fetchUrl(url);
    assert.ok([401, 403].includes(res.status), `${url} answered ${res.status}`);
  }
});

test('a presigned link fetches exactly that object, with the response headers the viewer needs', { skip }, async () => {
  const { url, expiresAt } = await storage.presignGet('/models/m.glb', { ttlSeconds: 120 });
  assert.ok(new Date(expiresAt) > new Date());
  const res = await fetchUrl(url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'model/gltf-binary');
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
});

test('a presigned link supports Range so video seeking works', { skip }, async () => {
  const { url } = await storage.presignGet('/videos/v.mp4', { ttlSeconds: 900 });
  const res = await fetchUrl(url, { Range: 'bytes=100-199' });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), `bytes 100-199/${bytes.length}`);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes.subarray(100, 200));
});

test('a link does not open other objects: changing the key or any signed part is refused', { skip }, async () => {
  const { url } = await storage.presignGet('/models/m.glb', { ttlSeconds: 120 });
  const other = url.replace('/site/models/m.glb', '/site/models/other.glb');
  assert.notEqual(other, url);
  assert.equal((await fetchUrl(other)).status, 403, 'another object with this signature');
  const longer = url.replace(/X-Amz-Expires=\d+/, 'X-Amz-Expires=604800');
  assert.equal((await fetchUrl(longer)).status, 403, 'extended lifetime');
  const forged = url.replace(/X-Amz-Signature=[0-9a-f]+/, `X-Amz-Signature=${'0'.repeat(64)}`);
  assert.equal((await fetchUrl(forged)).status, 403, 'forged signature');
  const bare = url.split('?')[0];
  assert.ok([400, 403].includes((await fetchUrl(bare)).status), 'no signature');
});

test('a link stops working when its lifetime ends', { skip }, async () => {
  const { url } = await storage.presignGet('/models/m.glb', { ttlSeconds: 1 });
  assert.equal((await fetchUrl(url)).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const res = await fetchUrl(url);
  assert.equal(res.status, 403, 'expired link refused');
  assert.match(await res.text(), /expired|Request has expired|AccessDenied/i);
});

test('CORS (server-wide on MinIO): the site origin is allowed, another origin gets no CORS grant, preflight honours it', { skip }, async () => {
  const { url } = await storage.presignGet('/models/m.glb', { ttlSeconds: 120 });
  const allowed = await fetchUrl(url, { Origin: ORIGIN });
  assert.equal(allowed.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(allowed.headers.get('access-control-expose-headers') || '', /Content-Range/i);
  const denied = await fetchUrl(url, { Origin: 'https://evil.example.test' });
  assert.equal(denied.headers.get('access-control-allow-origin'), null, 'no CORS grant to another origin');
  const pre = await fetch(url, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' } });
  assert.ok([200, 204].includes(pre.status), `preflight answered ${pre.status}`);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  const preBad = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'https://evil.example.test', 'Access-Control-Request-Method': 'GET' } });
  assert.equal(preBad.headers.get('access-control-allow-origin'), null, 'preflight from another origin is not granted');
});

test('API streaming (downloads) still works against the real bucket, including Range', { skip }, async () => {
  const chunks = [];
  const res = { statusCode: 0, headers: {}, status(c) { this.statusCode = c; return this; }, setHeader(k, v) { this.headers[k] = v; },
    json() { return this; }, end() { return this; }, destroy() {}, on() { return this; }, once() { return this; }, emit() { return true; },
    write(c) { chunks.push(Buffer.from(c)); return true; }, removeListener() {} };
  const { Writable } = require('node:stream');
  const sink = new Writable({ write(c, _e, cb) { chunks.push(Buffer.from(c)); cb(); } });
  const done = new Promise((resolve) => sink.on('finish', resolve));
  Object.assign(sink, { status(c) { res.statusCode = c; return sink; }, setHeader(k, v) { res.headers[k] = v; }, json() { return sink; } });
  await storage.sendObject(sink, '/videos/v.mp4', { range: 'bytes=0-9', filename: 'v.mp4' });
  await done;
  assert.equal(res.statusCode, 206);
  assert.match(res.headers['Content-Disposition'], /attachment/);
  assert.deepEqual(Buffer.concat(chunks), bytes.subarray(0, 10));
});

test('API streaming sends ETag and Last-Modified and answers a matching If-None-Match with 304', { skip }, async () => {
  const { Writable } = require('node:stream');
  const run = async (options) => {
    const headers = {}; let code = 0; const chunks = [];
    const sink = new Writable({ write(c, _e, cb) { chunks.push(Buffer.from(c)); cb(); } });
    const finished = new Promise((resolve) => sink.on('finish', resolve));
    Object.assign(sink, { status(c) { code = c; return sink; }, setHeader(k, v) { headers[k] = v; }, json() { return sink; }, end() { sink.destroy(); sink.emit('finish'); return sink; } });
    await storage.sendObject(sink, '/models/m.glb', options);
    await finished;
    return { code, headers, body: Buffer.concat(chunks) };
  };
  const first = await run({});
  assert.equal(first.code, 200);
  assert.ok(first.headers.ETag && first.headers['Last-Modified']);
  const again = await run({ conditional: { ifNoneMatch: first.headers.ETag } });
  assert.equal(again.code, 304);
  assert.equal(again.body.length, 0, 'no body re-sent');
  const changed = await run({ conditional: { ifNoneMatch: '"something-else"' } });
  assert.equal(changed.code, 200);
});
