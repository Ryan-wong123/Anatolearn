# Implementation Plan: AnatoLearn Anatomy Education Platform

**Branch**: `claude/great-ride-4njcck` (work branch; spec directory `specs/001-anatolearn-platform`) | **Date**: 2026-12-06 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-anatolearn-platform/spec.md`

**Note**: This is a *brownfield* plan. The platform already exists, so the plan records the current technical design (so it can be checked against the spec) and the work still needed to meet the spec, chiefly the two performance criteria the owner set on 2026-12-06. It does not propose a rewrite.

## Summary

AnatoLearn is a role-gated web platform for anatomy teaching: a React single-page app with a Three.js model viewer talks to a layered Express API over same-origin HTTP. PostgreSQL holds metadata, accounts and assessments; teaching files live behind a storage adapter (local disk or private S3). The system is already broad; most spec requirements have an implementation (see [research.md](research.md) for the evidence level of each claim). The remaining planned work is:

1. **Meet SC-006** (50 MB model shown in 1 s): measure first, then fix asset delivery (caching, revalidation, optimisation) because today every asset request is `no-store` and hits the database.
2. **Meet SC-007** (about 1,000 concurrent students): load-test and size the API, database pool, cache and storage path.
3. **Close verification gaps** (browser and programme matrix, viewer lifecycle evidence, strict TypeScript).
4. **Resolve spec/code mismatches** (`.uasset`, embedded labels on download, stale Architecture.md versions).

## Technical Context

**Language/Version**: TypeScript ~6.0 (frontend, `strict` on and written out in the tsconfig files), JavaScript on Node 22 (backend, CommonJS)

**Primary Dependencies**: React 19, react-router-dom 7, Vite, Tailwind 4, Three.js 0.187 + three-mesh-bvh, lucide-react, @simplewebauthn/browser; Express 4, pg, multer 2, helmet, jsonwebtoken, redis, @aws-sdk/client-s3 (versions: `anatolearn/package.json`, `anatolearn/backend/package.json`)

**Storage**: PostgreSQL 16 (27 migration files in `backend/sql`, numbered 001-026); files via `backend/src/storage.js` adapter (`STORAGE_DRIVER=local|s3`) with Amazon S3 as the confirmed production store (owner decision 2026-12-06; private bucket; today the API streams after access checks with Range supported and no presigned URLs; decision of the same day: move to presigned URLs, see "Decision: S3 delivery path"); Redis as a disposable read cache

**Testing**: Node test runner (`test:viewer` 26, `test:models` 2, backend unit 54, backend integration needing PostgreSQL), Playwright browser and e2e suites (with axe accessibility checks)

**Target Platform**: Docker Compose for development; Kubernetes (ingress-nginx, HPA 2-8 API pods, ClamAV, backup cron job) on AWS for production; browsers Chrome, Edge, Firefox, Safari

**Project Type**: web application (SPA frontend + modular-monolith API)

**Performance Goals**: SC-006: model up to 50 MB shown in 1 s; SC-007: about 1,000 concurrent students; smooth 3D interaction (NFR-6); responsive video (NFR-9)

**Constraints**: all content authenticated and never publicly cacheable (NFR-13); uploads validated and virus-scanned; replicas × `DB_POOL_MAX` below PostgreSQL `max_connections`; 1 s for 50 MB implies about 400 Mbit/s effective throughput, which no ordinary Wi-Fi/WAN reaches (see research R1)

**Scale/Scope**: about 1,000 concurrent students; 103 API routes in 20 feature modules; 21 tables; 5 student sections plus teacher and administrator areas

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.* Status uses evidence from this session only (route inventory, config and code reading, baseline checks); "unverified" means not exercised here.

| Principle | Pre-research status | Evidence / note |
|---|---|---|
| I. Requirements authoritative | PASS | Spec carries PRD IDs unchanged; gaps are listed below, not hidden |
| II. Authenticated, role-based access | PASS at route level, runtime unverified | all 103 routes pass `authenticate` except 8 public ones: register, login, MFA, logout, health, programmes (contracts/api-routes.md). `/api/programs` is public and lists programme names only. Role and ownership checks (`requireTeacher`, `manage()`) are on the write routes. Runtime authorization tests exist (backend integration) but were not run here |
| III. Safe uploads and input | PASS (design), unverified | Size limits 200/200/50 MiB, format validation, zip guard, ClamAV scan, helmet, rate-limit store, gitleaks/CodeQL/Trivy in CI |
| IV. Storage behind an abstraction | PASS | `storage.js` adapter with local and S3 drivers; multer staging, commit and cleanup now go through it (T035); `storageBoundary.test.js` keeps other code off the file system (Architecture.md section 12) |
| V. Viewer lifecycle discipline | UNVERIFIED | Documented as implemented; no teardown evidence gathered in this session |
| VI. Typed, layered code | PASS (frontend) | 0 explicit `any` in `src`; layered backend modules present; TypeScript `strict` is on (the TypeScript 6 default, now explicit in tsconfig.app.json) and `tsc -b` passes; the backend is JavaScript |
| VII. Verification before completion | PARTIAL | Lint now clean; frontend/backend unit tests pass; integration, browser and e2e suites not run in this session; no Chrome/Edge/Firefox/Safari or four-programme matrix |
| VIII. Accessible, consistent UI | UNVERIFIED | axe checks exist in the browser suite; not run here |

**Gate result**: no violation blocks planning. PARTIAL and UNVERIFIED items become tasks, not exceptions. Re-check after design: unchanged (see end of this file).

## Project Structure

### Documentation (this feature)

```text
specs/001-anatolearn-platform/
├── spec.md              # Authoritative requirements (from docs/PRD.md)
├── plan.md              # This file
├── research.md          # Phase 0: decisions, evidence level, open risks
├── data-model.md        # Phase 1: spec entities mapped to tables
├── quickstart.md        # Phase 1: how to validate the platform end to end
├── contracts/
│   └── api-routes.md    # Phase 1: observed route + guard inventory
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks), not created by this command
```

### Source Code (repository root)

```text
anatolearn/                      # application root
├── src/                         # React app: api/, context/, components/ (viewer/, quiz/), pages/, types/
├── tests/                       # viewer + model-format tests, browser/ (Playwright + axe), e2e/
├── backend/
│   ├── src/
│   │   ├── modules/<feature>/   # *.routes.js -> controller -> service -> repository (20 modules)
│   │   ├── middleware/          # roles, ownership, contentAccess, uploads
│   │   ├── http/controller.js   # request/response adapter, streams, cookies
│   │   └── access.js, storage.js, cache.js, db.js, mfa.js, zipGuard.js, ...
│   ├── sql/                     # 001-026 migrations
│   └── tests/                   # unit + integration
├── k8s/{base,overlays}/         # HPA, ingress, migrate job, ClamAV, backup
├── Dockerfile*, docker-compose*.yml, ops/
docs/                            # PRD, Architecture, API, schema, testing log, design, deployment
.specify/, .agent/, AGENTS.md    # Spec Kit workflow, policies, agent rules
```

**Structure Decision**: keep the existing web-application layout (SPA + layered modular monolith). No new projects or services are introduced; performance work stays inside the asset-delivery path (`modules/assets`, ingress/CDN configuration) and the model pipeline.

## Phases and Work Packages

Work packages map to the constitution and spec; `/speckit-tasks` turns them into tasks.

- **WP1 Asset delivery for SC-006** (FR-2, NFR-7, NFR-10, NFR-13): add a repeatable load-time benchmark; make authenticated assets cacheable per user (`Cache-Control: private` with validators, conditional requests, Range) instead of `no-store`; remove the per-request ownership query from the hot path (cache the decision or sign short-lived URLs); decide the measurement point and the "normal network" definition with the owner (research R1).
- **WP2 Model optimisation for SC-006**: add an upload-time or offline optimisation step (mesh compression, texture compression) so a 50 MB source becomes a much smaller delivery file; keep the original for download (FR-19/FR-47).
- **WP3 Capacity for SC-007** (NFR-8): scripted load test of the student journey at 1,000 concurrent users; size HPA limits, `DB_POOL_MAX`, PgBouncer or `max_connections`, Redis, and serve large files from object storage or a CDN instead of the API pods when `STORAGE_DRIVER=s3`.
- **WP4 Verification gaps** (constitution VII, QG-1..QG-5): run integration, browser, e2e and axe suites; add Chrome/Edge/Firefox/Safari and four-programme coverage; viewer teardown evidence (SC-009); record in `docs/testing_log.md`.
- **WP5 Code quality** (constitution VI): TypeScript `strict` (done, T034); storage-adapter leakage (principle IV, done, T035).
- **WP6 Spec/code reconciliation**: `.uasset` is rejected at upload with an instruction to export to GLB first (FR-31, FR-47, NFR-18 say "where technically feasible"; record this as the accepted limit or plan support; see `docs/3d_model_tools.md`), embedded labels on download (FR-48), Architecture.md version and count drift, the S3 driver is built and S3 is now confirmed in scope (FR-50/51, FR-CS-1 to 4); remaining work is verifying it against a real bucket and the delivery path (WP1, WP3).

## Decision: S3 delivery path (T046) — 2026-12-06

**Owner decision: presigned S3 URLs.** Option rejected: keep API streaming (pods carry every byte, so SC-007 would need many more pods, bigger nodes and PgBouncer). Option deferred: CloudFront signed URLs (best for distant users; most setup; cached objects can outlive an unpublish). Revisit CloudFront if first-visit latency for remote students is the remaining gap after T030.

**Design (to be built in T047, tested in T048):**
- With `STORAGE_DRIVER=s3`, the API runs the existing authentication, role, programme, publication and download-permission checks **once per load** and returns a short-lived presigned `GET` link for exactly one object (new route in `modules/assets`, behind `authenticate`). The browser then fetches the bytes straight from S3, with Range support. The bucket stays private.
- **Lifetimes** (configurable, bounds enforced): models and captions 120 s; video 900 s because the player issues later Range requests, and the player asks the API for a fresh link and resumes at the current position if one expires. Links are never longer than the configured maximum of 3,600 s.
- **Downloads** (FR-19, FR-20, FR-46) stay API-streamed for now: they are rare, the permission is re-checked on every request and the `downloads` row is written per request. Revisit only if load tests show otherwise.
- Local driver (development) and legacy multi-file glTF companions keep API streaming; the viewer falls back to the current URL when no link is offered.
- **Bucket changes**: a CORS rule for the app origins (GET and HEAD, `Range` header, exposing `Content-Range`, `Accept-Ranges`, `Content-Length`); no public access; no new IAM permission (the instance or pod role that already has `s3:GetObject` signs the link). The app's Content-Security-Policy must allow the bucket host for `connect-src`, `media-src` and `img-src`.
- **New dependency**: `@aws-sdk/s3-request-presigner` (official AWS package, Apache-2.0, same SDK major as the existing client). The owner's choice of presigned URLs is the approval; the constitution's dependency check (licence, audit) still runs in T047.
- **Accepted trade-offs** (constitution Principle IV, spec FR-CS-4, NFR-13): a link copied or forwarded works until it expires, and unpublishing or signing a user out does not cancel links already issued; the exposure is limited to one object for the link lifetime. Presigned URLs differ per request, so the browser does not reuse a cached copy across visits: repeat-visit caching (T026) applies only to API-streamed responses. SC-006 targets the first visit, so this does not affect it.
- **Effect on load tasks**: T027 now applies to the link-issuing route (one ownership lookup per load, optionally cached briefly), T032 sizes API pods for requests instead of bytes, and the load test (T008) must follow the link step to measure S3 directly.

## Complexity Tracking

No constitution violations require justification. Items that deviate (principles IV and VI) are tracked as work packages WP5, not accepted as exceptions.

## Post-design Constitution Re-check

Phase 1 produced documentation only; no principle status changed. PASS/PARTIAL/UNVERIFIED statuses above stand. The design adds one open decision for the owner (research R1: how the 1-second target is measured).
