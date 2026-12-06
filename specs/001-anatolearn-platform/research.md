# Research: AnatoLearn Anatomy Education Platform

Phase 0 output. Each entry gives a decision, rationale, alternatives and the **evidence level**: *read* (seen in code/config this session), *ran* (executed this session) or *claimed* (only stated in project docs).

## R1. How to meet "50 MB model in 1 second" (SC-006)

- **Finding (read)**: teaching assets are served with `Cache-Control: private, no-store`, each request first runs an ownership query (`assets.service.js`), and files are streamed by the API (`res.sendFile` locally, an object stream for S3). Models up to 200 MiB are accepted at upload, so a "standard" 50 MB model is a typical case. No load-time measurement exists in the repo or docs (no GPU/performance certification, Architecture.md section 13).
- **Arithmetic**: 50 MB in 1 s needs about 400 Mbit/s (50 × 8 = 400) of sustained throughput plus server time, decoding and GPU upload. That is only plausible on a wired campus LAN or from a local cache; typical Wi-Fi, home broadband and WAN links will not reach it.
- **Decision**: treat the target as two measurable parts and ask the owner to confirm which one SC-006 means: (a) **delivery**: a repeat visit loads from the browser's private cache or a conditional request in well under 1 s; (b) **first visit**: the *delivered* file is optimised to a size the stated network can fetch in 1 s (for example under 5-10 MB at 40-80 Mbit/s), while the 50 MB original stays available for download. Implement caching and optimisation either way; measure on a defined reference network.
- **Rationale**: caching and compression address the repeat case cheaply; only reducing delivered bytes can meet the first-visit case on ordinary networks; the original must be kept for FR-19/FR-47 downloads.
- **Alternatives**: raise hardware only (does not beat the network limit); a public CDN (rejected: NFR-13 forbids publicly accessible content, so only signed short-lived URLs or private caching are acceptable); stream partial model data progressively (larger redesign, deferred).
- **Open owner decision**: reference network ("normal network conditions") and whether first-visit or repeat-visit load must be 1 s.

## R2. Capacity for about 1,000 concurrent students (SC-007)

- **Finding (read)**: backend pods autoscale 2-8 (`k8s/base/hpa.yaml`) with a default pool of 10 connections each, about 80 database connections at the maximum; docs warn to keep replicas × `DB_POOL_MAX` below `max_connections` or add PgBouncer. A Redis read cache exists for selected reads and dashboard aggregates. Sessions are looked up in PostgreSQL (`auth_sessions`). Every asset request runs a database lookup.
- **Evidence gap**: no load test exists ("no GPU/concurrency performance certification"). Whether 1,000 concurrent *active* users means 1,000 simultaneous model downloads or mostly browsing is not specified.
- **Decision**: define the load profile with the owner (suggested default: 1,000 signed-in students, 80% browsing/quiz traffic, 20% simultaneously loading a model or video), build a scripted load test of that journey (k6 or Playwright-driven), and size from results. Prefer serving large files from object storage with short-lived private URLs so API pods are not the bandwidth bottleneck.
- **Alternatives**: scale pods only (limited by the database pool without PgBouncer); cache session lookups in Redis (possible, adds revocation latency, needs a decision).

## R3. TypeScript strictness (constitution VI)

- **Finding (read)**: `tsconfig.app.json` has `noUnusedLocals/Parameters` but not `strict`; 0 explicit `any` in `src`. **Decision**: enable `strict` in one pass on a branch and fix errors in batches by folder; **alternative**: enable individual flags (`strictNullChecks` first) to keep each change reviewable. Not yet attempted.

## R4. Browser and programme coverage (NFR-17, QG-1)

- **Finding (claimed)**: docs state only in-app Chromium was exercised; no Firefox/Safari/Edge run and no four-programme browser matrix. **Decision**: extend the existing Playwright config to Chromium, Firefox and WebKit projects (Edge is Chromium; real Safari remains a manual check) and parametrise the key flows by programme. **Alternative**: BrowserStack-style service (cost, external data; needs owner approval).

## R5. Storage abstraction leakage (constitution IV)

- **Finding (read)**: `storage.js` has local and S3 drivers, but `middleware/uploads.js` (multer disk storage) and services still call local file-system paths. **Decision**: route reads/writes/deletes through the adapter and keep multer writing to a temp area before the adapter commits. **Alternative**: leave local-only paths for development and document it (rejected: violates NFR-23 intent).

## R6. Requirement/code mismatches to reconcile

- `.uasset`: upload rejects it with a message to export to GLB (read, `uploads.js`); FR-31/FR-47/NFR-18 say "where technically feasible". **Decision pending**: accept as the documented limit or plan conversion support.
- Embedded labels on download (FR-48): Architecture.md notes an annotation export exists and embedded exports are out of scope for an earlier change; not verified.
- Cloud storage (FR-50/51, FR-CS-1/2) is listed "out of scope" in the PRD but an S3 driver exists (read). Spec status to be updated through the owner, not silently.
- `docs/Architecture.md` section 2 lists older dependency ranges than the manifests (for example React ^19.2.6 versus ^19.3.1 in `package.json`) (read).

## R7. Baseline evidence gathered this session

- *ran*: frontend `eslint` (now 0 problems), `tsc -b`, production build, `test:viewer` 26/26, `test:models` 2/2; backend `eslint --max-warnings 0`, unit tests 54/54.
- *not run*: backend integration tests (need PostgreSQL), Playwright browser and e2e suites, load or performance tests.
- *read*: route inventory (103 routes, 8 public) in [contracts/api-routes.md](contracts/api-routes.md).
