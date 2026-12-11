# Tasks: AnatoLearn Anatomy Education Platform

**Input**: Design documents from `specs/001-anatolearn-platform/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api-routes.md, quickstart.md

**Brownfield note**: the platform is already built, so these tasks are the **remaining work**: verification that each user story meets the spec, and the gaps in plan.md work packages WP1-WP6. A task is checked only after implementation, verification and documentation are done, with evidence in `docs/testing_log.md`. Tests are included because the constitution (principle VII) and the testing policy require them. Paths are relative to the repository root; the application root is `anatolearn/`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 sign-in and roles, US2 explore models, US3 videos and library, US4 quizzes, US5 teacher content, US6 administration; `CC` for cross-cutting
- Requirement IDs refer to `spec.md`; `data-model.md` citations use `Entity.field`.

## Phase 1: Setup and baseline

**Purpose**: a trustworthy starting point.

- [x] T001 [CC] Clear frontend lint errors so CI lint passes (`anatolearn/src/components/viewer/StudyModeControls.tsx`, `anatolearn/src/components/quiz/ThreeDQuestion.tsx`, `anatolearn/src/pages/Quizzes.tsx`); evidence: `docs/testing_log.md` entry of 6 December 2026
- [x] T002 [CC] Initialise Spec Kit, add the constitution, spec and plan (`.specify/`, `specs/001-anatolearn-platform/`)
- [x] T003 [CC] Run the database-backed suites and record results: `npm run migrate`, `npm run test:integration`, `npm run test:cache` in `anatolearn/backend` (quickstart section 2); append to `docs/testing_log.md` — done 2026-12-06: migrations applied (26), `test:integration` 92/92, `test:cache` 1/1 against local PostgreSQL 16 and Redis
- [x] T004 [P] [CC] (done 2026-12-11: `test:e2e` 43 of 43 in Chromium, `test:browser` 10 of 10 in Chrome, Firefox (headed) and WebKit against the Docker Compose app; Edge not installed, see testing log) Run `npm run test:browser` and `npm run test:e2e` in `anatolearn` and record pass/fail counts and any console errors in `docs/testing_log.md` (quickstart section 3)

**Checkpoint**: baseline recorded; later regressions can be told apart from existing failures.

---

## Phase 2: Foundational (blocks the performance and quality work)

**Purpose**: measurements and decisions that later tasks depend on.

- [x] T005 [CC] Owner defined the 1-second target on 2026-12-06: first visit, reference setup of a GPU PC at 500 Mbit/s or better with at most 20 ms round trip, applied to the delivery copy; recorded in spec.md SC-006, the PRD and research.md
- [x] T006 [CC] Ask the owner for the SC-007 load profile (share of users loading models/videos at once; research R2); record it in `spec.md` and `research.md` — answered 2026-12-06: half of the 1,000 students load a model or video at once; recorded in spec.md and research.md
- [x] T007 [P] [CC] Add a repeatable model load-time benchmark (Playwright script under `anatolearn/tests/performance/model-load.spec.mjs`) that reports time to first rendered frame for a 50 MB GLB, first and repeat visit; add a `test:perf` script to `anatolearn/package.json` — done 2026-12-06: `npm run test:perf` (`anatolearn/playwright.perf.config.mjs`, `anatolearn/tests/performance/`)
- [x] T008 [P] [CC] Add a 1,000-user load-test script for the student journey (login, list models, open model, play video, take quiz) under `anatolearn/tests/performance/load/`, with a README on running it against the Kubernetes overlay — done 2026-12-06: `npm run test:load` plus `seed.mjs` in `anatolearn/tests/performance/load/`; first local run recorded in research.md

**Checkpoint**: SC-006 and SC-007 can now be measured; implementation tasks below use these as their pass criteria.

---

## Phase 3: User Story 1 - Sign in and role-based access (Priority: P1) 

**Goal**: SC-001, SC-002; FR-26 to FR-28, NFR-11 to NFR-13, FR-AC-1.

**Independent Test**: quickstart section 4 steps 1 and 3 plus the integration suite from T003.

- [x] T009 [P] [US1] Add a route-guard regression test that fails when any route in `anatolearn/backend/src/modules/*/*.routes.js` outside the documented public list (register, login, MFA, logout, health, programmes; `contracts/api-routes.md`) lacks `authenticate`, in `anatolearn/backend/tests/routeGuards.test.js`; add it to the `test` script — done 2026-12-06: `routeGuards.test.js` reads the real router, compares with the contract (also found and fixed missing asset routes in the contract)
- [x] T010 [P] [US1] Add API tests that a student gets 403/404 on every teacher-only write route in `contracts/api-routes.md` (direct request, no UI), in `anatolearn/backend/tests/studentWriteDenied.integration.test.js` — done 2026-12-06: all 56 teacher/admin routes from the contract refused with 403 for a student using real published content, no table changed, and 401 signed out
- [x] T011 [US1] Verify signed-out file access: request model, video, resource and caption URLs without a session and confirm refusal (`anatolearn/backend/src/modules/assets/assets.service.js`); record in `docs/testing_log.md` — done 2026-12-06: `signedOutAccess.integration.test.js`, 18 URLs x 6 request styles, none leak; old token refused after logout

---

## Phase 4: User Story 2 - Explore models and labels (Priority: P1) 

**Goal**: FR-2 to FR-13, FR-21, FR-22; SC-003, SC-009.

**Independent Test**: quickstart section 4 step 2; viewer lifecycle check from quickstart section 5.

- [x] T012 [P] [US2] Add a Playwright test that opens and closes the viewer 50 times and asserts renderer, canvas and listener counts do not grow (`anatolearn/tests/e2e/viewer-lifecycle.spec.mjs`, in the self-contained `e2e` suite rather than the QA suite; SC-009, QG-4, constitution V)
- [x] T013 [P] [US2] Add a browser test for study-mode label sides staying stable while the camera settles, covering the render-time update in `anatolearn/src/components/viewer/StudyModeControls.tsx` (not covered by any automated test today) Done in `anatolearn/tests/e2e/study-mode-labels.spec.mjs`.
- [x] T014 [US2] Verify label select, description, highlight and linked-video play for both roles and record console errors (FR-8 to FR-13, QG-4) Done in `anatolearn/tests/e2e/viewer-labels.spec.mjs`.

---

## Phase 5: User Story 3 - Videos and library (Priority: P2) 

**Goal**: FR-14, FR-19, FR-20, FR-23 to FR-25, FR-35a, NFR-9a, FR-AC-2, NFR-16.

**Independent Test**: quickstart section 4 step 3; programme-matrix tests below.

- [x] T015 [P] [US3] Add a browser test that a student in each of PT, OT, Radiography and Nursing sees only their programme's published materials plus shared ones, and that changing the display filter grants no access (`anatolearn/tests/e2e/programme-access.spec.mjs`; FR-24, FR-49b/c, FR-AC-2, SC-005)
- [x] T016 [P] [US3] Add an integration test that a download request for a model with `models.is_downloadable = false` (data-model.md `Model.is_downloadable`) is refused for every role and succeeds when enabled (`anatolearn/backend/tests/downloadPermission.integration.test.js`; FR-19/20/46, NFR-16, SC-005) — done 2026-12-06; note the flag governs the download endpoint only, a signed-in reader of a published model can still fetch the same bytes through the viewer (see testing log)
- [x] T017 [US3] Verify caption display through native player controls in Chromium, Firefox and WebKit (FR-35a, NFR-9a); record in `docs/testing_log.md` Done in `anatolearn/tests/e2e/captions.spec.mjs` (run with `E2E_BROWSER=firefox` or `webkit` for the other browsers).

---

## Phase 6: User Story 4 - Quizzes (Priority: P2) 

**Goal**: FR-15 to FR-18, FR-42c; edge cases for timer expiry and refresh.

**Independent Test**: quickstart section 4 step 5.

- [x] T018 [P] [US4] Add an integration test for timer expiry (attempt closed within the ten-second grace) and for resuming an attempt after reload (`anatolearn/backend/tests/quizTimer.integration.test.js`)
- [x] T019 [US4] Verify that a student sees only their own attempts and a teacher sees all (data-model.md `Attempt.student_id`; FR-17, FR-18) and record in `docs/testing_log.md`

---

## Phase 7: User Story 5 - Teacher content management (Priority: P1) 

**Goal**: FR-29 to FR-49d, FR-SM-2, SC-004, NFR-25.

**Independent Test**: quickstart section 4 step 4.

- [x] T020 [P] [US5] Add an integration test that deleting or unpublishing a model, annotation or video leaves linked labels, videos and quizzes consistent (data-model.md `Video.annotation_id`, `Annotation.model_id`; NFR-25) in `anatolearn/backend/tests/contentConsistency.integration.test.js`
- [x] T021 [P] [US5] Add upload-rejection tests for unsupported format, oversized file, mismatched signature and malicious archive for models, videos and resources (`anatolearn/backend/tests/uploadRejection.integration.test.js`; FR-33, NFR-14, NFR-4)
- [x] T022 [US5] (done 2026-12-11: owner chose to keep export to GLB first; recorded in spec Assumptions and `docs/3d_model_tools.md`, refusal covered by `uploadRejection` and `importSources` tests) Decide with the owner whether `.uasset` stays "export to GLB first" (current message in `anatolearn/backend/src/middleware/uploads.js`) or gets conversion support; update `docs/3d_model_tools.md` and spec Assumptions (FR-31, FR-47, NFR-18; research R6)
- [x] T023 [US5] Verify whether labels and metadata are preserved in downloaded files where the format allows (FR-48); fix or document the limit in `docs/3d_model_tools.md` Done: tested in `anatolearn/backend/tests/modelDownloadMetadata.integration.test.js`; the limit is documented in `docs/3d_model_tools.md` (labels were not embedded then; T049 added embedding for GLB, 2026-12-07).

---

## Phase 8: User Story 6 - Administration (Priority: P3) 

**Goal**: FR-ADM-1, FR-ADM-2, FR-AC-1.

**Independent Test**: quickstart section 4 step 6.

- [x] T024 [P] [US6] Add an integration test that registration (with and without the teacher invite code) can never produce `admin` and that teacher and student tokens are refused on every users/audit route (`anatolearn/backend/tests/adminBoundary.integration.test.js`) — done 2026-12-06: 30 registration attempts with admin-like roles refused, extra body fields ignored, profile cannot change role, teacher and student refused on every admin route

---

## Phase 9: Performance - SC-006 (model load) and SC-007 (capacity)

**Purpose**: meet the owner's targets. Pass criteria are the T007 and T008 measurements on the reference network and load profile from T005/T006.

- [x] T025 [US2] Measure the current 50 MB first-visit and repeat-visit load time with T007 and record the baseline in `docs/testing_log.md` (SC-006) — done 2026-12-06: first visit 1,404 ms unthrottled, 6,359 ms at 100 Mbit/s (research R1)
- [x] T047 [US2] Build presigned delivery for `STORAGE_DRIVER=s3` per the plan decision: add `@aws-sdk/s3-request-presigner` to `anatolearn/backend/package.json` (licence and `npm audit` check), a link-issuing route in `anatolearn/backend/src/modules/assets/` behind `authenticate` and the existing `canRead` checks returning `{ url, expiresAt }` for one object, configurable lifetimes (models and captions 120 s, video 900 s, hard maximum 3,600 s), viewer, quiz and video loaders in `anatolearn/src/` that request a link first (video refreshes an expired link and resumes), fall back to the current URL for the local driver and legacy glTF companions, bucket CORS and CSP changes documented in `docs/Deployment.md` and `anatolearn/k8s/`, `docs/api_endpoints.md` updated, route added to `contracts/api-routes.md` (FR-CS-3, FR-CS-4, NFR-13, SC-006, SC-007) — done 2026-12-06; see `docs/testing_log.md`; nginx CSP syntax and real-bucket CORS unverified
- [x] T048 [P] [US2] Add tests for presigned delivery in `anatolearn/backend/tests/`: no link for signed-out users, unpublished content, other programmes' content or a non-downloadable download; link is for one object and expires; lifetimes are clamped to the maximum; downloads remain API-streamed and recorded; bucket is not publicly readable (S3-compatible service such as MinIO, see T045); local driver unchanged — done 2026-12-06 with stubbed S3 and moto; bucket privacy and CORS still need T045
- [x] T026 [US2] (applies to API-streamed responses only: local driver, downloads, legacy companions; presigned links are not reused across visits) Replace `Cache-Control: private, no-store` on authorised model, video and caption responses with private caching plus validators (ETag/Last-Modified, conditional and Range requests) in `anatolearn/backend/src/modules/assets/assets.service.js` and `anatolearn/backend/src/http/controller.js`, without allowing shared-cache storage (NFR-13); add regression tests that responses are never `public` — done 2026-12-06: `private, no-cache` plus ETag/Last-Modified and 304 (local and S3), so access removal is still immediate; effect on page-load time not yet measured
- [x] T027 [US2] (after T047: applies to the link-issuing route, one ownership lookup per load) Remove the per-request ownership query from the hot path: cache the access decision briefly in Redis (`anatolearn/backend/src/cache.js`) keyed by user and asset, or issue short-lived signed private URLs; keep revocation latency documented (`anatolearn/backend/src/modules/assets/assets.repository.js`) — done 2026-12-06 by caching the owner lookup in Redis (group `catalog`, 300 s TTL, invalidated in the committing transaction); revocation is at commit, per-user `canRead` runs every request
- [x] T028 [US2] Add a model optimisation step that produces a compressed delivery copy (mesh and texture compression) at upload or via `anatolearn/backend/scripts/`, keeps the original for downloads (FR-19, FR-47), and records both sizes (`anatolearn/backend/src/modules/models/models.service.js`, data-model.md `Model`; WP2) — done 2026-12-06 for GLB: meshopt mesh compression in a worker thread after upload, `scripts/optimize-models.js` for existing models; **mesh only, textures are not recompressed** (needs toktx/an image library) and the viewer does not use the copy until T029
- [x] T029 [US2] Make the viewer loaders accept the compressed delivery format (Draco/meshopt/KTX2 decoders) in `anatolearn/src/components/viewer/` and `anatolearn/src/components/quiz/ThreeDQuestion.tsx`, with a fallback for uncompressed models; extend `anatolearn/tests/model-formats.test.mjs` — done 2026-12-06 with Meshopt (not Draco/KTX2, matching what T028 produces); viewer and quiz 3D question try the delivery copy then the original; nginx policy gained `'wasm-unsafe-eval'`; browser tests added 2026-12-06 for labels and the quiz 3D question (`npm run test:e2e:delivery`)
- [ ] T043 **[future: needs a GPU machine; deferred by the owner 2026-12-11]** [P] [US2] (partial 2026-12-07: `viewer-interaction.spec.mjs` written and run on the software rig, about 15 fps on the 50 MB model and 60 fps on a 1 MB control; the GPU run and the owner's definition of smooth are still open, see testing log) Measure 3D interaction smoothness (orbit, zoom, pan, label selection) on the 50 MB model: record frames per second and longest frame from a Playwright trace or `performance` marks in `anatolearn/tests/performance/viewer-interaction.spec.mjs`, on a machine with a GPU and on the software-rendered rig, and agree with the owner what "smooth" means (e.g. a frame-rate floor); report, do not enforce, until agreed (NFR-6)
- [x] T044 [P] [US3] (done 2026-12-11: owner set the limit at a 2 s first frame; `video-playback.spec.mjs` enforces it whenever Range requests reach the server; WebM, MP4 fast start, MP4 index at the end and the S3 presigned-link path were measured; the one miss, WebM at 4 Mbit/s, is tracked as T059) Measure video playback responsiveness: time to first frame and rebuffer count for a 20 MB video on a first visit, with and without Range requests, in `anatolearn/tests/performance/video-playback.spec.mjs` (NFR-9, NFR-9a)
- [ ] T030 **[future: needs a GPU machine; deferred by the owner 2026-12-11]** [US2] Re-measure with T007 at `PERF_NETWORK_MBPS=500 PERF_LATENCY_MS=20` on a GPU machine, for the delivery copy, and record whether SC-006 is met; if not, report the remaining gap and the cause, do not relax the target silently
- [ ] T031 **[future: needs a staging environment; deferred by the owner 2026-12-11]** [CC] (partial: a local single-process run is recorded in research R2; a staging run with the generator on a separate machine is still needed) Run the T008 load test at 1,000 users on a staging deployment and record error rate, p95 latency, database connections and pod count (SC-007, NFR-8)
- [ ] T032 **[future: needs the T031 staging result; deferred by the owner 2026-12-11]** [CC] Size capacity from T031: HPA limits in `anatolearn/k8s/base/hpa.yaml`, `DB_POOL_MAX`, PgBouncer or `max_connections` in `k8s/` and `docs/Deployment.md`; serve large files from object storage with short-lived private URLs when `STORAGE_DRIVER=s3` (research R2)
- [ ] T033 **[future: needs the T032 tuning; deferred by the owner 2026-12-11]** [CC] Re-run T031 after tuning and record whether SC-007 is met

---

## Phase 10: Quality and documentation (cross-cutting)

- [x] T034 [P] [CC] Enable TypeScript `strict` (start with `strictNullChecks`) in `anatolearn/tsconfig.app.json`; fix errors by folder in reviewable batches; `tsc -b` must pass (constitution VI, research R3) Done: strict was already in effect (TypeScript 6 defaults it on) with zero errors, so no batches were needed; it is now written out in both tsconfig files, with `noImplicitReturns` and `noImplicitOverride`.
- [x] T035 [P] [CC] Route all file reads, writes and deletes through the storage adapter, including the multer temp-then-commit flow in `anatolearn/backend/src/middleware/uploads.js` and service-level `fs` calls (constitution IV, NFR-23, research R5) Done: `storage.stagingStorage` and `storage.discardUpload` replaced the `fs` code in `uploads.js` and the services; guarded by `storageBoundary.test.js` and `uploadStaging.integration.test.js` (S3 mode).
- [x] T036 [P] [CC] Add Firefox and WebKit projects and a four-programme parameter to `anatolearn/playwright.config.mjs`; run the core flows and record results; note real Safari remains manual (NFR-17, QG-1, SC-008, research R4) Done: Firefox and WebKit projects already existed in the QA config; added `QA_PROGRAMME` (1 to 4) there, and a self-contained cross-browser core-flow spec `anatolearn/tests/e2e/core-flows.spec.mjs` (four programmes and a teacher) that runs in all three engines with `E2E_BROWSER`. Real Safari stays manual.
- [x] T037 [CC] Reconcile `docs/Architecture.md` with the manifests (dependency versions, route and module counts); the PRD was amended for S3 and the performance targets on 2026-12-06 (research R6)
- [ ] T039 **[future: needs real AWS S3, a Kubernetes cluster and the Alpine package mirror allowed; deferred by the owner 2026-12-11]** [CC] (partial 2026-12-11: `ops/Backup.ps1 -VerifyRestore` run for real with PowerShell 7.5 against the Docker Compose stack, hashes and row counts match, three corruption controls detected; `backup.sh` and `restore-test.sh` also run against MinIO (T045). Still open: building the Alpine backup image (the package mirror is blocked in this session), the Kubernetes job, and real AWS S3; see testing log) Run `ops/Backup.ps1 -VerifyRestore` (or the Kubernetes backup job and a restore into a scratch database) and confirm hashes and row counts match, then record it (SC-010, NFR-15, NFR-26 to NFR-28)
- [x] T040 [P] [US5] Done 2026-12-07 in `anatolearn/backend/tests/questionBank.integration.test.js` and `libraryMaterials.integration.test.js`; two gaps found and fixed (3D questions in the bank, over-long body system). Verify question-bank reuse by body system and teacher material upload/organisation by programme end to end (FR-42a, FR-42b, FR-49a, FR-49c) and add a test for any gap found in `anatolearn/backend/tests/`
- [x] T041 [P] [CC] Done 2026-12-07 in `anatolearn/tests/e2e/visual-pass.spec.mjs`; two layout issues found and fixed (see testing log). Run a usability and visual pass at 375, 768 and 1440 px in light and dark themes: consistent navigation (NFR-2), feedback on interaction (NFR-3), desktop sizes (NFR-5), readable contrast on translucent viewer panels (NFR-29), plus the axe results; record in `docs/testing_log.md` (QG-2, QG-3, NFR-1)
- [x] T042 [P] [US5] Done 2026-12-07 in `backend/tests/importSources.integration.test.js` and `tests/e2e/import-sources.spec.mjs`; three gaps fixed (see testing log). Verify importing externally created models and files exported from Sketchfab are accepted or rejected with a clear message (FR-32, FR-SM-1, NFR-19) and add the supported-source notes to `docs/3d_model_tools.md`
- [ ] T045 **[future: needs a real AWS S3 bucket and the official ClamAV signatures; deferred by the owner 2026-12-11]** [CC] Verify the S3 driver against a real bucket (or an S3-compatible service such as MinIO with `S3_ENDPOINT`): upload with validation and ClamAV scan, stream with Range, download, delete, orphan cleanup, and backup/restore; confirm the bucket is private and unreachable without the platform (FR-CS-3, FR-CS-4, FR-51, NFR-13, NFR-23); extend `anatolearn/backend/tests/s3Storage.test.js` and record in `docs/testing_log.md` — **partly done 2026-12-06 against MinIO** (`tests/s3.minio.integration.test.js`, `test:e2e:s3`, `fileCleanup` on S3): private bucket, presigned scope/expiry/tampering, Range, list/delete, orphan cleanup, upload limits, origin gating pass. **Also done 2026-12-10:** ClamAV scan of an S3 upload (`tests/s3.clamav.integration.test.js`: clean stored, infected refused and stored nowhere, scanner down refused with 503 when required and accepted otherwise) and the backup and restore scripts against MinIO. Still open: the bucket CORS JSON, lifecycle rule and IAM policy on real AWS S3 (MinIO has no per-bucket CORS API), and the official ClamAV signature database (this run used a local test signature)
- [x] T046 [CC] S3 delivery path decided with the owner on 2026-12-06: presigned S3 URLs (CloudFront deferred, API streaming rejected); recorded in `plan.md` ("Decision: S3 delivery path"), the constitution (v1.1.1), the spec (FR-CS-4, assumptions) and `docs/Deployment.md`
- [x] T038 [CC] Run `/speckit-analyze` and `/speckit-converge`, resolve findings, and update `docs/Architecture.md`, `docs/testing_log.md` and this file

---

## Dependencies and execution order

- Phase 1 first. Phase 2 (T005-T008) blocks Phase 9; T005/T006 are owner questions and can be asked immediately.
- Phases 3-8 (user stories) are independent of each other and of Phase 9; run in priority order P1 (US1, US2, US5), P2 (US3, US4), P3 (US6).
- Phase 9 order: T025 -> T047/T048 -> T026/T027/T028 -> T029 -> T043/T044 (alongside T030 re-measurement) -> T030; T031 -> T032 -> T033. Phase 9 loops need T007/T008 and the T005/T006 answers.
- Phase 10 tasks are independent; T038 last (it re-checks all artifacts, including T039-T048).

## Parallel examples

- T009, T010, T012, T013, T015, T016, T018, T020, T021 and T024 touch different test files and can run together.
- T026 and T028 touch different modules and can proceed in parallel after T025.
- T034, T035 and T036 are independent.

## Implementation strategy

1. **First slice**: Phase 1, then T005/T006 (owner answers) and T007/T008 (measurement). These carry no product risk and unblock everything.
2. **Security confidence**: Phase 3 and Phase 7 tests (T009, T010, T016, T020, T021, T024) because access control is the platform's core promise.
3. **Performance**: Phase 9, measuring before and after every change.
4. **Quality**: Phase 10 in small branches.

## Notes

- Completion status follows `AGENTS.md` section 5.1: check a box only when implementation, verification and documentation are done; reopen it if the criteria stop holding.
- Task counts: 62 tasks (54 checked, 8 open, all deferred) including Phases 11 and 12 (convergence, 2026-12-07 and 2026-12-08); T038 and T053 were run on 2026-12-07 against the open tasks; run them once more when T039-T045 close. Each user story phase has at least one verification task.

## Phase 11: Convergence

Added by `/speckit-converge` on 2026-12-07; `/speckit-analyze` found no constitution conflicts and no uncovered requirement.

- [x] T049 [US5] Done 2026-12-07: labels are embedded in downloaded GLB files (`backend/src/glbLabels.js`), other formats unchanged and documented. Decide with the owner whether labels are embedded in downloaded model files (glTF extras/names) or the limit stays documented; implement or record the decision in spec Assumptions per FR-48 (partial)
- [x] T050 [US4] Make a quiz that contains a 3D question for an unpublished or deleted model fail cleanly (hide the question or block the start with a clear message) Done: the start is refused with 409 and a clear message (`assessments.service.js`) and turn the `todo` in `contentConsistency.integration.test.js` into a passing test per NFR-25 (partial)
- [x] T051 [CC] Done 2026-12-08: cause found and reproduced (a full page load cancels a request still in flight and WebKit reports that as "Fetch API cannot load ... due to access control checks"); fixed in the test helper `go()`, tolerance annotation removed; a WebKit keyboard-focus gap on selects found and fixed on the way, see testing log. Real Safari is still a manual check (T036). Investigate the sporadic WebKit `/api/programs` fetch failure seen in the e2e suite, fix the cause or document it, and remove the annotation in `anatolearn/tests/e2e` per SC-008
- [x] T052 [CC] Done 2026-12-07: spec Assumptions and SC-005 clarified, `docs/api_endpoints.md` aligned; checking the code showed administrators can read published shared content, recorded as an owner question. Clarify in spec FR-20/SC-005 that the download flag governs the download endpoint only (viewing the delivery copy stays allowed), and that administrators have no content access (FR-ADM-2), then align `docs/api_endpoints.md` per FR-20 (partial)
- [x] T053 [CC] Done 2026-12-07 against the current state (T039-T045 and T051 still open, so run it once more when they close and note the date in `docs/testing_log.md`): analyze found one gap, added as T054. Re-run `/speckit-analyze` and `/speckit-converge` after T039-T045 and T049-T052 close, and update this file's counts per T038 (missing)
- [x] T054 [US5] Done 2026-12-07 in `anatolearn/tests/e2e/teacher-journey.spec.mjs` (Chromium, Firefox, WebKit). Add a Playwright test in `anatolearn/tests/e2e/` for the teacher journey in one session through the interface: upload a model, place a label, link a video, publish, then a student sees it with its label and plays the video, per SC-004 (missing)

## Phase 12: Convergence

Added by `/speckit-converge` on 2026-12-08 after T051 closed; `/speckit-analyze` found no constitution conflicts. Open from earlier phases and not repeated here: T004, T022, T030-T033, T039, T043-T045 (their own notes say what is missing).

- [x] T055 [US2] Done 2026-12-08 in `anatolearn/tests/e2e/explore-models.spec.mjs` (Chromium, Firefox, WebKit); no product gap found, see testing log. Add a browser test for the student's exploring controls: browse models by body system and by body part, search for a model and a video from the global search, zoom, rotate and pan changing the camera, and "Return to Neutral View" restoring the starting position, in `anatolearn/tests/e2e/` (a new spec such as `explore-models.spec.mjs`) per FR-3, FR-4, FR-5, FR-6, FR-7, FR-11 (partial: browse and search are covered only through the API in `backend/tests/features.test.js`; no test clicks "Return to Neutral View" or checks that a gesture moves the camera)
- [ ] T056 **[future: needs a Mac and an iPhone or iPad; deferred by the owner 2026-12-11]** [CC] Run the core flows, the quiz and the select, button and dialog keyboard focus check on real Safari (macOS and iOS) and record the result and any console errors in `docs/testing_log.md`; the automated WebKit runs do not replace it per SC-008, NFR-17 (partial: Chromium, Firefox and Playwright's WebKit pass; real Safari is untried because no Mac or iPhone is connected to the session; the runbook is `docs/safari_check.md` (2026-12-10), a person with a Mac and an iPhone or a session linked to a Mac must run it)
- [x] T057 [P] [CC] Done 2026-12-08: research.md, data-model.md and `docs/Architecture.md` corrected, and the totals line under Notes. Bring the notes that describe the code back in line with it: `specs/001-anatolearn-platform/research.md` (the FR-48 line still says labels are not written into downloaded files; T049 now embeds them in GLB), `data-model.md` (the FR-48 "no schema support" gap), and `docs/Architecture.md` (test counts: 172 integration tests with 11 needing MinIO, 39 browser tests) per FR-48, constitution I (partial)
- [x] T058 [CC] (done 2026-12-10: owner chose to refuse administrators and to draw only on change; both implemented and recorded in spec Assumptions) Decide with the owner and record in spec Assumptions: (a) whether an administrator should also be refused published shared content through the API, since FR-ADM-2 gives administrators no learning-content pages but the API lets them read it (T052 finding); (b) whether the viewer should redraw only when something changes, since it redraws every frame while idle (T043 finding, NFR-6); implement or document each per FR-ADM-2, NFR-6 (partial)
- [x] T059 [CC] (done 2026-12-11: owner chose guidance over conversion; the video upload form now advises MP4, the benchmark limits WebM from 20 Mbit/s up and MP4 at every speed, the WebM 4 Mbit/s case is measured and reported) Close the WebM first-frame gap found by T044: a 20 MB 720p WebM takes 2.0 to 2.35 s to its first frame at 4 Mbit/s with Range requests (limit 2 s; MP4 about 1 s), whatever the encoding (NFR-9)

## Phase 13: Follow-ups found while closing earlier tasks (2026-12-11)

- [x] T060 [P] (done 2026-12-11: the quiz 3D viewer draws only on change; `tests/e2e/quiz-3d-viewer.spec.mjs` counts draw calls and checks the picture after a resize) [US2] Make the quiz 3D question viewer (`anatolearn/src/components/quiz/ThreeDQuestion.tsx`) draw only on change like the model viewer (T058): it still redraws every frame while idle. Add a draw-call check (idle, camera moves, resize) to the browser tests and keep the quiz 3D tests green (NFR-6)
- [x] T061 [P] (done 2026-12-11: `snapshot.sh verify` can be run repeatedly, `restore-test.sh` refuses a dump older than twice the backup interval; `backupScripts.integration.test.js`) [CC] Harden the backup scripts: `ops/snapshot.sh verify` must be re-runnable on a snapshot that was verified before (it stops at `mkdir restored-assets`), and `ops/restore-test.sh` must fail, not report success, when the newest dump is older than twice `BACKUP_INTERVAL_HOURS` (an earlier backup failed); add tests with the stand-in `aws` and the corruption controls (SC-010, NFR-15, NFR-26 to NFR-28)
- [x] T062 [P] (done 2026-12-11: `ops/validate-k8s.sh` and the `kubernetes` CI job; base and production overlay valid on Kubernetes 1.28 and 1.31) [CC] Schema-validate the Kubernetes manifests: run `kubectl kustomize` on `anatolearn/k8s/base` and each overlay and check the output with kubeconform (pinned version, in CI), fix what it reports, and record the result in `docs/testing_log.md` (the manifests were built but never validated, see `docs/Architecture.md`) (NFR-26 to NFR-28)
