# Research: AnatoLearn Anatomy Education Platform

Phase 0 output. Each entry gives a decision, rationale, alternatives and the **evidence level**: *read* (seen in code/config this session), *ran* (executed this session) or *claimed* (only stated in project docs).

## R1. How to meet "50 MB model in 1 second" (SC-006)

- **Finding (read)**: teaching assets are served with `Cache-Control: private, no-store`, each request first runs an ownership query (`assets.service.js`), and files are streamed by the API (`res.sendFile` locally, an object stream for S3). Models up to 200 MiB are accepted at upload, so a "standard" 50 MB model is a typical case. No load-time measurement exists in the repo or docs (no GPU/performance certification, Architecture.md section 13).
- **Arithmetic**: 50 MB in 1 s needs about 400 Mbit/s (50 × 8 = 400) of sustained throughput plus server time, decoding and GPU upload. That is only plausible on a wired campus LAN or from a local cache; typical Wi-Fi, home broadband and WAN links will not reach it.
- **Decision**: treat the target as two measurable parts and ask the owner to confirm which one SC-006 means: (a) **delivery**: a repeat visit loads from the browser's private cache or a conditional request in well under 1 s; (b) **first visit**: the *delivered* file is optimised to a size the stated network can fetch in 1 s (for example under 5-10 MB at 40-80 Mbit/s), while the 50 MB original stays available for download. Implement caching and optimisation either way; measure on a defined reference network.
- **Rationale**: caching and compression address the repeat case cheaply; only reducing delivered bytes can meet the first-visit case on ordinary networks; the original must be kept for FR-19/FR-47 downloads.
- **Alternatives**: raise hardware only (does not beat the network limit); a public CDN (rejected: NFR-13 forbids publicly accessible content, so only signed short-lived URLs, signed CloudFront URLs/cookies or private caching are acceptable; with S3 confirmed, presigned or CloudFront-signed delivery is a real option that would take model bytes off the API pods); stream partial model data progressively (larger redesign, deferred).
- **Owner decision (2026-12-06)**: the target is the **first visit**, on the reference setup in spec SC-006 (500 Mbit/s or better, 20 ms or less round trip, GPU PC) and for the delivery copy (about 10 MB or less); the 50 MB original stays downloadable. Earlier note: the target is the **first visit**. The reference network ("normal network conditions") is still not named, so the first-visit case can only be met by reducing delivered bytes (WP2) or by an agreed fast network; caching (WP1) helps repeat visits only.
- **Baseline measured (ran, 2026-12-06)**: `npm run test:perf`, a synthetic 50 MB GLB, Chromium without a GPU, local backend. Unthrottled (localhost): first visit 1,404 ms (file download 270 ms), repeat visit 1,349 ms (download 196 ms again, nothing cached). Throttled to 400 Mbit/s: 2,881 ms first visit (download 1,324 ms). Throttled to 100 Mbit/s: 6,359 ms (download 4,337 ms). So the 1 s target is **not met even on localhost** on this rig, the browser's parse and render time is a large part of it, and a repeat visit is no faster. Rig caveats: software rendering and a synthetic mesh are slower or different from a real GPU and real model; the numbers are a baseline, not a certification.

## R2. Capacity for about 1,000 concurrent students (SC-007)

- **Finding (read)**: backend pods autoscale 2-8 (`anatolearn/k8s/base/hpa.yaml`) with a default pool of 10 connections each, about 80 database connections at the maximum; docs warn to keep replicas × `DB_POOL_MAX` below `max_connections` or add PgBouncer. A Redis read cache exists for selected reads and dashboard aggregates. Sessions are looked up in PostgreSQL (`auth_sessions`). Every asset request runs a database lookup.
- **Evidence gap (before 2026-12-06)**: no load test existed. **Owner answer (2026-12-06)**: assume half of the 1,000 students load a model or video at the same moment (about 500 simultaneous 20-50 MB downloads).
- **Baseline measured (ran, 2026-12-06)**: `npm run test:load`, 1,000 students over 30 s, half loading the 50 MB model or 20 MB video, against **one** backend process on a 4-CPU, 15 GB machine that also ran PostgreSQL, Redis and the load generator. Result: 5,458 requests, 101 failed (1.85%), all `UND_ERR_CONNECT_TIMEOUT` (the server did not accept the connection within 10 s). Sign-in median 13.7 s and p95 39.6 s (it verifies a cost-10 bcryptjs hash on the Node event loop); list models median 7.4 s; model file median 9.0 s; about 17 GB transferred in 77 s. This shows one process on a shared machine cannot carry the load. It does **not** show what the Kubernetes deployment (2-8 pods, managed database) does; that needs T031 on staging with the generator on a separate machine.
- **Decision**: define the load profile with the owner (suggested default: 1,000 signed-in students, 80% browsing/quiz traffic, 20% simultaneously loading a model or video), build a scripted load test of that journey (k6 or Playwright-driven), and size from results. Large files will be served from S3 through short-lived presigned URLs so API pods are not the bandwidth bottleneck (owner decision 2026-12-06, plan "Decision: S3 delivery path"); the load test must follow the link step.
- **Alternatives**: scale pods only (limited by the database pool without PgBouncer); cache session lookups in Redis (possible, adds revocation latency, needs a decision).

## R3. TypeScript strictness (constitution VI)

- **Finding (read)**: `tsconfig.app.json` has `noUnusedLocals/Parameters` but not `strict`; 0 explicit `any` in `src`. **Decision**: enable `strict` in one pass on a branch and fix errors in batches by folder; **alternative**: enable individual flags (`strictNullChecks` first) to keep each change reviewable. **Result (7 December 2026, ran)**: the finding was wrong. TypeScript 6.0 turns `strict` on by default, so `tsc -b` already checked everything strictly with zero errors (a deliberate `const x: string = null` fails the build). No error batches were needed. `strict` is now written out in `tsconfig.app.json` and `tsconfig.node.json`, with `noImplicitReturns` and `noImplicitOverride` (3 `override` keywords added to `ErrorBoundary`). Still off, by choice: `noUncheckedIndexedAccess` (43 errors) and `exactOptionalPropertyTypes` (33 errors).

## R4. Browser and programme coverage (NFR-17, QG-1)

- **Finding (claimed)**: docs state only in-app Chromium was exercised; no Firefox/Safari/Edge run and no four-programme browser matrix. **Decision**: extend the existing Playwright config to Chromium, Firefox and WebKit projects (Edge is Chromium; real Safari remains a manual check) and parametrise the key flows by programme. **Alternative**: BrowserStack-style service (cost, external data; needs owner approval).

## R5. Storage abstraction leakage (constitution IV)

- **Finding (read)**: `storage.js` has local and S3 drivers, but `middleware/uploads.js` (multer disk storage) and services still call local file-system paths. **Decision**: route reads/writes/deletes through the adapter and keep multer writing to a temp area before the adapter commits. **Alternative**: leave local-only paths for development and document it (rejected: violates NFR-23 intent).

## R6. Requirement/code mismatches to reconcile

- `.uasset`: upload rejects it with a message to export to GLB (read, `uploads.js`); FR-31/FR-47/NFR-18 say "where technically feasible". **Decision pending**: accept as the documented limit or plan conversion support.
- Embedded labels on download (FR-48): **verified 7 December 2026** (T023). The download is the stored original, byte for byte, so the file's own metadata survives; labels and descriptions added in the app are not written into the file and leave the platform only through the annotation export. Documented in `docs/3d_model_tools.md`; embedding them would be new work and an owner decision.
- Cloud storage (FR-50/51, FR-CS-1/2): the PRD lists it out of scope, but an S3 driver exists (read) and the owner decided on 2026-12-06 that storage uses S3. The spec now treats it as in scope (FR-CS-3/4) and the constitution was amended to v1.1.0; the PRD text is unchanged pending the owner's go-ahead.
- `docs/Architecture.md` section 2 lists older dependency ranges than the manifests (for example React ^19.2.6 versus ^19.3.1 in `package.json`) (read).

## R7. Baseline evidence gathered this session

- *ran*: frontend `eslint` (now 0 problems), `tsc -b`, production build, `test:viewer` 26/26, `test:models` 2/2; backend `eslint --max-warnings 0`, unit tests 54/54.
- *not run*: backend integration tests (need PostgreSQL), Playwright browser and e2e suites, load or performance tests.
- *read*: route inventory (103 routes, 8 public) in [contracts/api-routes.md](contracts/api-routes.md).
