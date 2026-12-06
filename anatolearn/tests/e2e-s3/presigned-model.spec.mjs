import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cleanup, createUser, newStamp, pool, signIn } from '../e2e/helpers.mjs';
import { buildGlb } from '../performance/make-glb.mjs';

// With STORAGE_DRIVER=s3 the viewer must fetch a model straight from the bucket through a presigned link. Needs an S3-compatible
// server at S3_TEST_ENDPOINT. Limits: moto (used in development of this test) answers cross-origin requests whatever the bucket's
// CORS rule says and does not check signatures, so this proves the flow, not CORS correctness or signature enforcement; run it
// against MinIO (CORS is then server-wide, see below) or a real bucket for those (task T045). The Vite dev server does not apply the nginx Content-Security-Policy.
const backend = createRequire(fileURLToPath(new URL('../../backend/', import.meta.url)));
const { S3Client, CreateBucketCommand, PutBucketCorsCommand, PutObjectCommand } = backend('@aws-sdk/client-s3');
const endpoint = process.env.S3_TEST_ENDPOINT;
const BUCKET = 'anatolearn-e2e';
const s3 = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: process.env.S3_TEST_ACCESS_KEY || 'test', secretAccessKey: process.env.S3_TEST_SECRET_KEY || 'test' } });
const FRONTEND_ORIGIN = 'http://localhost:5176';
const stamp = newStamp('s3e');
let student, model;

const putCors = () => s3.send(new PutBucketCorsCommand({ Bucket: BUCKET, CORSConfiguration: { CORSRules: [{
  AllowedOrigins: [FRONTEND_ORIGIN], AllowedMethods: ['GET', 'HEAD'], AllowedHeaders: ['Range'],
  ExposeHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'Content-Type'], MaxAgeSeconds: 3000 }] } }));

test.beforeAll(async () => {
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET })).catch((error) => { if (!/BucketAlready/.test(error.name)) throw error; });
  // MinIO has no per-bucket CORS API: start it with MINIO_API_CORS_ALLOW_ORIGIN=http://localhost:5176 instead.
  await putCors().catch((error) => { if (!/not implemented/i.test(error.message)) throw error; });
  const key = `models/anatomy/${stamp}.glb`;
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: buildGlb(300_000), ContentType: 'model/gltf-binary' }));
  student = await createUser(stamp, 'student', 'Student');
  const id = (await pool.query('INSERT INTO models(title,file_path,is_published,program_id,file_size) VALUES($1,$2,true,1,300000) RETURNING id', [`S3 model ${stamp}`, `/${key}`])).rows[0].id;
  model = { id, path: `/${key}` };
});
test.afterAll(async () => { await cleanup(stamp); await pool.end(); });

async function openViewer(page) {
  const requests = [];
  page.on('request', (request) => { if (request.url().includes('.glb') || request.url().includes('/api/assets/link')) requests.push(request.url()); });
  await signIn(page, student);
  await page.goto(`/3dviewer/${model.id}`);
  return requests;
}

test('the model is fetched from the bucket with a presigned link, not through the API', async ({ page }) => {
  const requests = await openViewer(page);
  await expect(page.locator('canvas').first()).toBeAttached();
  await expect(page.getByText('Loading model...')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const link = requests.find((url) => url.startsWith('/api/assets/link') || url.includes('/api/assets/link'));
  const direct = requests.find((url) => url.startsWith(endpoint) && url.includes('.glb'));
  expect(link, 'asked the API for a link').toBeTruthy();
  expect(direct, 'fetched the file from the bucket').toBeTruthy();
  expect(new URL(direct).searchParams.get('X-Amz-Expires')).toBe('120');
  expect(requests.some((url) => url.startsWith('http://localhost:5176/models/') || url.includes(':5058/models/')), 'the API did not stream the file').toBe(false);
});

test('another origin cannot read a presigned link from the browser (CORS)', async ({ page }) => {
  const { getSignedUrl } = backend('@aws-sdk/s3-request-presigner');
  const { GetObjectCommand } = backend('@aws-sdk/client-s3');
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: model.path.slice(1) }), { expiresIn: 60 });
  await page.goto('http://127.0.0.1:5176/');   // same server, different origin: not in the CORS rule
  const result = await page.evaluate((target) => fetch(target).then((r) => `status ${r.status}`, (e) => `blocked: ${e.name}`), url);
  expect(result).toMatch(/^blocked/);
  await page.goto('http://localhost:5176/');   // the allowed origin can read it
  expect(await page.evaluate((target) => fetch(target).then((r) => `status ${r.status}`, (e) => `blocked: ${e.name}`), url)).toBe('status 200');
});
