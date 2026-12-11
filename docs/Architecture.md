# AnatoLearn Technical Architecture

Implementation reference, updated 22 October 2026. Paths are relative to `anatolearn/` unless stated otherwise. This document describes implemented behavior; [PRD.md](PRD.md) remains the product requirements reference and [coding_guidelines.md](coding_guidelines.md) contains engineering constraints.

## 1. System overview

AnatoLearn combines a React learning/authoring interface, an Express API, PostgreSQL metadata, Redis read caching, and teaching files held in local storage or Amazon S3. Students explore annotated models, watch videos, take assessments and open programme-specific resources. Teachers manage publication, programme assignment, download permissions, annotations, question banks and grading.

```mermaid
flowchart TB
  subgraph browser["Browser: React + TypeScript"]
    App["main.tsx / App.tsx<br/>Providers and React Router"]
    Pages["ProtectedRoute / Layout / pages<br/>Dashboard, models, videos, quizzes, library"]
    Viewer["Viewer.tsx + components/viewer<br/>Three.js scene and annotation tools (draws only on change)"]
    Client["api/api.ts<br/>JSON, multipart and downloads"]
    Media["Native media and model loaders<br/>Images, video, captions and model files"]
    App --> Pages
    Pages --> Viewer
    Pages --> Client
    Viewer --> Media
    Pages --> Media
  end

  Proxy["Same-origin proxy<br/>Vite in development/preview<br/>Equivalent reverse proxy in production"]
  Client -->|"/api: bearer JWT and session cookie"| Proxy
  Media -->|"Protected asset URLs: session cookie"| Proxy

  subgraph backend["Backend: Node.js + Express modular monolith"]
    Server["server.js<br/>Listener and maintenance startup"]
    ExpressApp["app.js<br/>CORS, origin checks, JSON and route registration"]
    Routes["modules/feature/feature.routes.js<br/>Endpoint paths and middleware bindings"]
    Guards["access.js + middleware/<br/>Authentication, roles and content access"]
    Uploads["middleware/uploads.js<br/>Multer and failed-upload cleanup"]
    Controller["feature.controller.js + http/controller.js<br/>Plain inputs/results, cookies, exports and streams"]
    Services["feature.service.js<br/>Validation, business rules and transactions"]
    Repositories["feature.repository.js<br/>Parameterized SQL"]
    Storage["storage.js adapter (local or S3)<br/>Validation, staging, safe paths, presigned links and file operations"]
    Maintenance["maintenance.js<br/>Session expiry and retention"]
    Pool["db.js<br/>pg.Pool"]

    Server --> ExpressApp
    Server --> Maintenance
    ExpressApp --> Routes
    Routes --> Guards
    Routes --> Uploads
    Routes --> Controller
    Controller --> Services
    Services --> Repositories
    Services --> Storage
    Services -.->|"Acquire/release transaction connections"| Pool
    Guards -->|"Session and content lookups"| Repositories
    Repositories --> Pool
    Repositories -.->|"Selected read caches"| Cache["cache.js: versions, TTLs and fallback"]
    Services -.->|"Dashboard aggregates"| Cache
    Cache --> Pool
    Cache --> Redis[("Redis: disposable read cache")]
    Maintenance --> Pool
  end

  Proxy --> ExpressApp
  Database[("PostgreSQL 16<br/>Accounts, sessions, content and assessments")]
  Files[("Teaching files: local PUBLIC_DIR or Amazon S3<br/>Models, delivery copies, videos, resources, thumbnails and captions")]
  Pool --> Database
  Storage --> Files
  Uploads --> Files
  Controller -->|"Authenticated file streaming"| Files
```

Arrows show calls and dependencies; responses return through the HTTP adapter and proxy. Feature modules (20 directories under `backend/src/modules`) cover annotations, announcements, assessments, assets, auth, catalog, dashboard, favorites, models, ownership, passkeys, profile, publicCatalog, questionBank, questions, quizzes, resources, search, users and videos. Authentication and role/content guards apply according to each route; public auth/health/programme endpoints register before the global API gate. The assets service checks ownership and access before the adapter streams a file. Services manage transaction lifetimes and pass the same connection to transactional repository methods. Section 20 describes these boundaries in detail.

There is no public static teaching-file middleware. Vite's public directory is disabled so a production build does not copy uploaded files into its output; development filesystem deny rules also block alternate `/public` and `/@fs` paths to teaching files/backend configuration.

## 2. Stack and runtime

| Area | Manifest/configuration |
|---|---|
| UI | react / react-dom ^19.3.1, TypeScript ~6.0.2 (`strict` on, written out in both tsconfig files) |
| Navigation | react-router-dom ^7.18.5, BrowserRouter |
| Build | vite ^8.0.12, @vitejs/plugin-react ^6.2.1 |
| Styling | tailwindcss ^4.3.3 through @tailwindcss/vite ^4.3.4 (no PostCSS step), Google Fonts |
| Rendering | three ^0.187.0 and three-mesh-bvh ^0.9.18; OrbitControls, GLTFLoader (with the Meshopt decoder), OBJLoader, USDLoader, DecalGeometry |
| Icons | lucide-react ^1.67.0; some SVG drawing/legacy icons remain |
| Account security (browser) | @simplewebauthn/browser ^14.0.0, qrcode ^1.5.4 |
| Backend | Node 22 containers, express ^4.21.2, cors ^2.8.5, dotenv ^16.4.7, helmet ^8.3.0, express-rate-limit ^8.7.3 |
| Authentication | jsonwebtoken ^9.0.2, bcryptjs ^2.4.3, @simplewebauthn/server ^14.0.3 |
| Persistence | PostgreSQL 16, pg ^8.23.1, redis ^6.3.1 (read cache and shared rate limits), multer ^2.2.0 |
| File storage | local files or Amazon S3 through @aws-sdk/client-s3 ^3.1161.0 and @aws-sdk/s3-request-presigner ^3.1185.0 |
| Model optimisation | @gltf-transform/core, @gltf-transform/extensions and @gltf-transform/functions ^4.5.1, meshoptimizer ^1.3.0 |
| Tests | @playwright/test ^1.64.1, @axe-core/playwright ^4.14.0, node:test; ESLint ^10.14.0 with typescript-eslint ^8.72.1 and eslint-plugin-security ^4.2.1 |

Versions are declared dependency ranges and are checked against the manifests by `backend/tests/docsManifest.test.js`. `npm run build` runs `tsc -b` then Vite; `npm run lint` runs ESLint. Frontend tests are `test:viewer` and `test:models`; end-to-end suites are `test:e2e`, `test:e2e:delivery`, `test:e2e:s3` and the Docker-based `test:browser`. Backend scripts are `test`, `test:integration` and `test:cache`. TypeScript uses ES2023, bundler resolution and no emit.

**Counts (7 December 2026, read from the code):** 20 backend feature modules; 109 routes registered on the Express app, 8 of them public (the rest sit behind the `/api` gate; contract in `specs/001-anatolearn-platform/contracts/api-routes.md`); 27 migration files in `backend/sql` (numbers 001 to 026; two files share the number 023, applied in file-name order); 22 tables; 16 pages, 20 top-level components plus the account, content, dashboard, quiz and viewer folders, 2 hooks.

## 3. Source responsibilities

| Path | Responsibility |
|---|---|
| src/main.tsx | React root, StrictMode and global CSS |
| src/App.tsx | provider composition and route tree |
| src/api/api.ts | same-origin JSON/multipart calls, bearer headers, selected-programme header, downloads and session-expiry notification |
| src/context/AppContext.tsx | identity/session, programme selection and theme provider |
| src/context/AppContextState.ts | AppContext definition, identity types and useAppContext hook |
| src/context/ToastContext.tsx / ToastContextState.ts | provider plus separate context/hook definitions for transient notifications |
| src/context/ConfirmContext.tsx / ConfirmContextState.ts | promise-based confirmation provider plus separate context/hook definitions |
| src/components/Layout.tsx | authenticated navigation, mobile menu, programme/theme/account controls and Outlet |
| src/components/ProtectedRoute.tsx | frontend token-presence guard |
| src/components/ContentSettings.tsx | teacher programme assignment, model download controls and quiz timer settings |
| src/components/QuestionBank.tsx | searchable bank, body-system category editing, import and removal |
| src/components/Dialog.tsx | dialog semantics, initial focus, focus trap, Escape and focus restoration |
| src/components/viewer/ | viewer overlays, data/editor hooks, sampling, serialization and projection helpers |
| src/types/anatomy.ts | shared model/annotation/payload/geometry types |
| backend/src/access.js | JWT extraction/verification and content policy predicates |
| backend/src/server.js | process startup, maintenance scheduling and backwards-compatible app export |
| backend/src/app.js | Express composition, CORS/origin/JSON middleware, ordered route registration and error handling |
| backend/src/modules/ | feature routes, controller bindings, business services and SQL repositories |
| backend/src/http/controller.js | request-to-input and result-to-response adapter, cookies, exports and file streams |
| backend/src/middleware/ | shared role gates, direct content/attempt authorization and Multer upload/cleanup |
| backend/src/assessments.js / quizQuestions.js / questionBank.js | compatibility exports for existing tests/tools; implementation lives in feature modules |
| backend/src/storage.js | the storage adapter: local and S3 drivers, upload staging and commit, safe paths, presigned links, model/resource/video validation and glTF reference checks |
| backend/src/cache.js / rateLimitStore.js | Redis read cache with PostgreSQL version keys; shared rate-limit counters |
| backend/src/assetLinks.js / assetCleanup.js / quota.js | presigned-link policy, orphan file sweep, per-teacher storage quota |
| backend/src/modelOptimizer.js / modules/models/models.delivery.js | compressed viewing copy of uploaded GLBs |
| backend/src/mfa.js / passkeys.js / passwords.js / sessionPolicy.js | second factor, passkeys, password rules, session lifetimes |
| backend/src/db.js | dotenv configuration and pg.Pool |
| backend/sql/001..026 | initialization, seed data and additive schema changes (27 files; see section 11) |
| backend/tests/ | unit, policy and integration tests, helpers (API harness, route inventory, GLB maker) and disposable browser-fixture tooling |
| tests/ | focused viewer-helper and model-parser regressions, plus `e2e`, `e2e-delivery`, `e2e-s3`, `browser` and `performance` suites |
| docs/ | setup, API, database, storage, formats and verification records |

Provider components are separate from context/hook definitions so development hot reload does not replace a context while retaining consumers of the old object. These files share one context per concern. Pages consume contexts and the API client; they do not import other pages.

## 4. Routing and shell

Provider order is AppProvider -> ToastProvider -> ConfirmProvider -> BrowserRouter. Public routes sit outside Layout; protected routes share its navigation shell.

| Route | Component |
|---|---|
| / | redirect to /dashboard |
| /login, /register | Login, Register |
| /dashboard | Dashboard |
| /3dviewer | ModelGallery |
| /3dviewer/:modelId | Viewer |
| /videos | Videos |
| /videos/:videoId | VideoPlayer |
| /quizzes | Quizzes |
| /library | Library |

There are no role-specific frontend routes. ProtectedRoute checks token presence; the backend verifies JWT validity and authorizes content. A JSON API 401 clears stored frontend identity and notifies AppProvider, causing protected content to redirect to Login. There is no refresh-token flow.

Layout uses pathname equality or a child-path prefix for active navigation. A hamburger menu exposes all five sections below xl; account controls adapt to narrow widths. Shared Dialog wrappers trap keyboard focus, close through an explicit callback on Escape, and restore the invoking element's focus.

## 5. Identity, global state and session delivery

Registration accepts name, normalized email, password, student/teacher role and optional programme ID. It stores a bcrypt hash and returns an account, then the UI navigates to Login. Login returns `{ token, user }`; the JWT includes id, name, role, program_id and a UUID sid, with a 24-hour expiry. Teacher self-registration remains available; there is no invitation/approval workflow.

Login also sets `anatolearn_session`, an HttpOnly, SameSite=Lax cookie with a 24-hour maximum age and Secure in production. The cookie allows native image/video/document and model dependency requests to authenticate without URL tokens. API callers may use the Bearer header; it takes precedence over the cookie. Login persists sid in auth_sessions. Every authenticated request verifies the JWT and joins its unexpired, unrevoked session to the current users row, so backend permissions use current database identity. Logout revokes the presented session, clears the cookie and frontend session storage; copied bearer tokens for that session immediately fail. Tokens issued before migration 009 require a fresh login.

| State | Ownership/persistence |
|---|---|
| token/user | AppProvider; sessionStorage anatolearn_token / anatolearn_user |
| role | login response/stored user; development-only UI preview can change it |
| program | selected display name; sessionStorage anatolearn_program, synchronized to account programme when Layout initializes |
| theme | localStorage anatolearn_theme, initially OS preference or light; HTML root dark class |
| notifications | ToastProvider, three-second success/error queue |
| confirmation | ConfirmProvider, one pending choice |
| filters/forms/assessment/annotation UI | page-local state or viewer hooks |

The frontend still does not decode JWT claims. Identity for presentation comes from the login response; backend authorization uses the verified session and current database user. The development role preview never alters backend permissions. The viewer canvas background remains a separate local light/dark option.

## 6. Publication, programme and download policy

`canRead` allows teachers to inspect content and drafts across programmes. Students can read only published records whose program_id matches their authenticated account, or whose program_id is null (shared content). This policy applies to lists, direct model/video reads, annotations, quiz questions/start/submit and asset requests; it is not dependent on a client `published=true` parameter.

The API client sends the selected programme name in an encoded `X-Program-Name` header. List responses additionally filter to that programme plus shared records. A selector change reloads page lists and dashboard counts. Selecting another programme does not grant a student access beyond their account programme. Teachers can use ContentSettings to assign models, videos, quizzes and resources to a programme or to all programmes. Changing this assignment does not change the account's programme.

Models have `is_downloadable`, default false. The download endpoint requires both read access and the flag, for students and teachers. Gallery buttons reflect the permission and teachers can enable/disable it. Viewing and downloading are separate application permissions; allowing WebGL rendering necessarily delivers model bytes to an authenticated browser. This is not DRM and cannot prevent a viewer from extracting received bytes.

Attempt detail/answer reads require the owning student or a teacher. All student history queries use the authenticated user ID. Thumbnail writes are teacher-only. Student favourites accept only accessible content and reads exclude unpublished or other-programme records. Content-deletion triggers remove related favourite rows.

## 7. HTTP and asset delivery

API_BASE is `/api`; assets use relative same-origin paths. apiFetch includes credentials, Bearer headers and selected-programme headers, handles JSON/multipart content types, and surfaces backend messages. Downloads use authenticated blob fetches, Content-Disposition filenames, temporary object URLs and cleanup.

CORS allows configured FRONTEND_ORIGINS, credentials and Content-Disposition exposure. Unsafe requests with an untrusted Origin are rejected. Default development origins are localhost ports 5173 and 4173. Express 4 route registration wraps promise-returning handlers so failures reach the JSON error middleware; upload/validation failures return client errors, unexpected failures a generic 500.

Assets under /models, /videos, /resources and /thumbnails require authentication and a readable owning database record. Legacy glTF companions are permitted only when referenced by an accessible stored glTF model. Path resolution remains inside PUBLIC_DIR. Responses use private/no-store cache controls and nosniff; sendFile retains byte-range support for native media playback. There is no unrestricted static-file fallback.

## 8. Pages and teacher workflows

| Page | Implemented behavior |
|---|---|
| Dashboard | student attempt metrics, recent activity and favourites (models, videos, quizzes, library items; the former "Available for you" count tiles were removed, though `GET /api/dashboard` still returns `counts`); teacher filtered content counts and management links |
| ModelGallery | 300ms debounced title/description/system/part search, metadata filters, keyboard-activatable cards, preview, upload/edit/publication/delete, download and annotation export; programme/download settings |
| Videos | local title search, playback, student favourites; teacher upload/edit/publication/delete, annotation linking and programme assignment |
| VideoPlayer | dedicated native player, MP4/WebM source types, visible loading failure |
| Quizzes | student timed/untimed attempts, scores, history and owned answer review; teacher authoring, question-bank copies, timer/programme settings, all student results and manual grading |
| Library | searchable PDF/document/photo/link resources; teacher upload/metadata editing/publication/delete/programme assignment; authenticated Open and external Visit |

Gallery cards support Enter/Space without intercepting nested controls. Headers and list rows wrap at narrow widths. Inputs and actions have shared focus-visible treatment. Some legacy viewer feedback still uses native alert dialogs; the application does not claim complete accessibility certification.

## 9. Viewer ownership and lifecycle

Viewer.tsx owns scene, camera, renderer, controls, source model/meshes, annotation markers, numbered sprite hotspots, hit targets and pending visuals through refs. React state holds annotations, interaction mode, selection, visibility and form/overlay state. No scene singleton or Three.js object is stored in React state.

| Module | Boundary |
|---|---|
| useViewerContent | route validation, model/video API data, stale-response protection, neutral-view persistence |
| useAnnotationEditor | draft/form state, save lock, create/update/delete calls, scene-epoch/mounted guards |
| ViewerOverlay / panels | presentational composition, list expansion, linked video and drag callbacks |
| drawingSamples / useDrawingSamples | plain screen/world/mesh-index samples and preview state |
| bindViewerEvents | DOM subscriptions and unsubscribe closure |
| annotationMapping | persisted/runtime kinds, payloads, draft defaults, identity matching |
| loadViewerAnnotations | ordered loading/render callbacks and newly generated cache persistence |
| basicAnnotationVisuals | plain descriptions for legacy/point visuals |
| projectedMaskData | camera snapshot, projector bounds and normalized mask data |
| projectedMask | alpha canvases, decal geometry/filtering/cache, painted-pixel hit testing and disposal |
| createAnnotationBadge | badge canvas; Viewer owns resulting sprite texture/material |

Projection helpers contain Three.js operations but no global scene state. Scene/resource ownership remains in Viewer; this differs from the older literal single-file guideline.

The lifecycle effect creates a 75-degree perspective camera, antialiased renderer with pixel ratio capped at 2, damped OrbitControls, ambient/directional lighting and the model loader. GLTFLoader handles GLB/glTF, OBJLoader handles OBJ and USDLoader handles USDZ. The model is framed or restored to its saved neutral view. Reset falls back to computed framing even if no neutral view has been saved. Only teachers generate missing thumbnails.

Drawing modes are view/point/highlight/region. Projection stores normalized mask points, projector orientation/position/size and the dominant source mesh. Decal geometry is filtered to the first visible surface, cached as arrays in JSONB and restored on reload. If filtering rejects every triangle, the helper retains the unfiltered fallback. Students can render old uncached annotations without attempting teacher-only cache writes.

Teachers can move an existing annotation by choosing Move and clicking a new surface position. The anchor and legacy geometry are translated; projected geometry is regenerated against the hit source mesh. Annotation IDs and video links remain intact. Stale save responses are ignored. Selection/hover reveals the corresponding visual; list items and numbered hotspots expose label identity and details/video actions.

Cleanup advances the scene epoch, cancels animation/thumbnail frames and region timers, unsubscribes events, clears hit targets/pending/annotation resources, disposes model geometry/materials/textures and controls/renderer, removes the canvas and clears refs. Late model loads dispose their results. The animation loop updates controls and renders without React state changes. Scene creation depends on model ID and file path. React Effect Events deliver current editor/role/visibility callbacks without recreating WebGL on UI changes or neutral-view saves. The effect-dependency warnings are resolved.

## 10. Assessments and question bank

Teachers configure an optional time_limit_seconds between 30 and 86400. Starting a student attempt creates a UUID quiz_sessions row with student/quiz IDs, server start/deadline and a complete question snapshot. The response omits answer keys. The timer UI corrects device-clock offset using server_now and counts down to the server deadline and automatically submits on expiry; the backend accepts a ten-second transport grace and rejects later submissions. Untimed sessions have a null assessment deadline but a separate session_expires_at lease, default 24 hours; timed sessions retain at least their deadline plus transport grace. Cancel/navigation closes the session through an authenticated keepalive request when possible.

Submission requires the owner's unused session and exactly one answer per snapshot question. Unknown/duplicate/missing questions and invalid MCQ options are rejected; unanswered questions are represented explicitly and score zero. A transaction locks the session, inserts the attempt and every answer, and consumes the session. Failures roll back everything; duplicate submission is rejected. MCQs grade immediately; open-ended questions set pending_review.

Manual grading accepts only open-ended answers with finite scores from 0 to 100. It locks the parent attempt, updates the answer and recalculates the overall question-weighted percentage in one transaction when all open-ended answers have scores. Student history/review uses owner-authorized endpoints. Teacher View Results lists both graded and pending attempts with student names.

Question mutations use a parent-quiz lock and transaction. Starting an assessment takes a shared parent lock while snapshotting, so concurrent edits cannot invalidate that snapshot. Quizzes with attempts or active sessions reject question edits/deletes/imports with 409; teachers create a new quiz for revised assessments. Quiz type is derived from its question formats.

The teacher-only question bank stores independent MCQ/open-ended questions with body-system categories. Teachers save existing quiz questions to the bank, search/edit/remove bank records and copy them into other quizzes. Editing/deleting a bank item does not change its previously imported quiz copies.

## 11. Database and migration history

| Table | Purpose |
|---|---|
| programs, users | programme names and hashed-password role accounts |
| models | paths, publication, programme/system/part, thumbnail, neutral view and download permission |
| annotations | model FK, point/highlight/region_fill type, text/color and geometry JSONB |
| videos | media path, publication/programme, optional annotation FK |
| quizzes, quiz_questions | assessment metadata/timer and per-quiz questions/category/answer keys |
| quiz_sessions | UUID, student/quiz, question snapshot, start/deadline/absolute lease/consumption |
| auth_sessions | UUID sid, user FK, expiry, revocation and creation timestamps |
| question_bank | independent reusable questions and body-system categories |
| quiz_attempts, quiz_attempt_answers | owner, score/status, responses and grading |
| resources | pdf/document/image/link, path or URL, publication/programme |
| downloads | best-effort authenticated model-download audit |
| favorites | unique user/type/item reference, cleaned by content-deletion triggers |
| announcements | programme-targeted notices with expiry |
| audit_log, user_activity | account and security events; recent-activity feed |
| passkeys, webauthn_challenges | registered WebAuthn credentials and short-lived challenges; MFA columns live on users |
| cache_versions | one UUID per cache group, bumped by triggers (migration 023) |
| schema_migrations | which migration files have been applied |

The models table also holds the compressed viewing copy (`delivery_path`, `delivery_size`, `delivery_format`, migration 026) and file sizes. Tables: 22.

Shared types remain in src/types/anatomy.ts and are re-exported by components/viewer/types.ts. Runtime annotation kinds include point/draw/region/projectedDraw/projectedRegion; database kinds are point/highlight/region_fill. Projection cache, opacity and view data live in annotation_data JSONB.

The server applies `backend/sql` migrations in file-name order at start (`migrate.js`, advisory-locked; set `RUN_MIGRATIONS=false` where a job runs them): 001 schema and 002 seed are only for a new database, 003 to 026 are additive and safe to repeat. There are 27 files because two share the number 023 (3D quiz questions, then cache versions). Do not rerun destructive 001/002 initialization scripts against existing content. Existing models begin with downloads disabled; existing quizzes remain untimed. The original seed dataset is unchanged and still differs from PRD prototype fixtures.

## 12. File storage and deployment

| Asset | Directory under PUBLIC_DIR | Upload support | Limit |
|---|---|---|---|
| Models | models/anatomy | GLB 2.0, embedded glTF 2.0, OBJ, USDZ | 200 MiB |
| Videos | videos | MP4/WebM | 200 MiB |
| Materials | resources | PDF, DOC/DOCX, PNG/JPEG/WebP; HTTP(S) links store URL | 50 MiB |
| Thumbnails | thumbnails/model-ID.png | teacher PNG-data submission | 10 MB JSON request limit |

**Storage boundary (constitution IV, T035).** Teaching files are read, written, listed and deleted only through `backend/src/storage.js`. Uploads follow stage, validate, commit: `storage.stagingStorage` gives multer its staging folder and file names (the upload root: the public folder for the local driver, a temp folder for S3); validation and the virus scan run on the staged file; `storage.persist` commits it (a no-op locally, a copy to S3 with the staged file then removed); a refused or failed upload is removed with `storage.discardUpload`. `middleware/uploads.js`, the model, resource and asset services contain no file-system code. Only `zipGuard.js` and `scan.js` (they read the staged file while it is validated and scanned) and `migrate.js` (SQL files) still use `fs`; `tests/storageBoundary.test.js` fails if any other file starts using `fs`, `resolveAsset` or the storage roots, and `tests/uploadStaging.integration.test.js` (S3 mode) fails if a staged file is left behind.

Upload filenames use UUIDs. Model validation checks GLB structure headers, glTF version/embedded dependencies, OBJ vertices/faces or USDZ archive signature. Material validation checks selected type, extension and basic file signatures. Legacy local glTF companions can be served through ownership checks; new multi-file glTF uploads must be converted to GLB or embedded glTF. OBJ currently loads geometry without a companion MTL upload workflow. USDZ support depends on the installed USDLoader's format subset; Unreal .uasset is rejected with an export-to-GLB instruction. See 3d_model_tools.md.

storage.js centralizes the configured local root, safe resolution, validation and upload staging (middleware/uploads.js only configures Multer's limits and file filters and calls the adapter). storage.js is the storage adapter: `STORAGE_DRIVER=local` keeps files under the public directory, `STORAGE_DRIVER=s3` keeps them in a private S3 bucket (uploads are validated and virus-scanned by ClamAV on the API host first, then streamed to S3; downloads stream back through the ownership and access checks, never as public bucket URLs). Uploads are also bounded by `src/quota.js` (per-teacher and site-wide byte limits, tracked in `file_size` columns) and `src/zipGuard.js` (rejects archives that expand beyond a limit, such as zip bombs in DOCX/PPTX/USDZ files).

Deleting a model, video or resource removes its stored files after the database row is deleted (`src/assetCleanup.js`): files another row still references are kept, only the known upload folders are touched, and a failed removal is logged without failing the deletion. `npm run cleanup:orphans` (dry run by default, `--delete` to remove) lists files in storage that no row refers to, skipping files younger than 24 hours and glTF companions; it covers uploads from before this behaviour existed. ops/Backup.ps1 creates consistent database-and-file snapshots and optionally verifies an isolated restore.

### Authentication, sessions and accountability
Sign-in sets an HttpOnly session cookie backed by an `auth_sessions` row (absolute 24-hour lifetime plus an idle timeout tracked by `last_seen_at`; staff 120 minutes, students 480). Unsafe cookie requests need the double-submit CSRF header. Teachers and administrators use TOTP two-factor authentication (`src/mfa.js`: encrypted secrets, single-use codes, hashed recovery codes). Wrong passwords at login, on password change, account deletion and two-factor setup/changes all feed one per-account lockout; a locked account is refused even with the right password. A passkey (WebAuthn, `src/modules/passkeys/`, `src/passkeys.js`) is an alternative second factor: the login response lists the available `methods`, and the passkey endpoints verify the browser's assertion against the stored public key, a single-use challenge, the site origin and the signature counter. Passwords follow `src/passwords.js`. Teachers manage only content they own (`owner_id`; `src/ownership.js` and the `manage()` route guard, with a test that every mutating content route is guarded); administrators manage accounts, not content. Security-relevant audit actions are also written as structured `security_event` log lines (`src/audit.js`), which CloudWatch metric filters turn into alarms (`ops/cloudwatch/setup-alarms.sh`). Deleting a quiz that has attempts or active sessions is refused (409) so a cascade cannot erase student results.

### Continuous integration
GitHub Actions runs a Chromium browser job (`npm run test:e2e`, `anatolearn/tests/e2e`, which runs in Firefox or WebKit with `E2E_BROWSER=firefox|webkit` (Firefox needs `E2E_HEADED=1` under `xvfb-run -a` on a machine without a GPU), and also holds the core-flow, viewer lifecycle, study-mode label, label and video, and programme-access specs, starting its own backend and Vite server against a Postgres service and using Chromium's virtual WebAuthn authenticator for passkeys), backend unit and integration tests with ESLint and `eslint-plugin-security`, frontend lint, type-check, tests and build, `npm audit`, a Docker build, gitleaks secret scanning, CodeQL, Trivy image/dependency scanning and a commit-hygiene check.
The self-contained e2e suite can also serve the production build through `ops/nginx.conf` instead of Vite: `npm run build`, then `E2E_NGINX=1 npx playwright test -c playwright.e2e.config.mjs` (needs an `nginx` binary; T051).

Compose runs PostgreSQL 16 and Node 22 frontend/backend development services on 5432/5173/5000. PUBLIC_DIR=/public points to the mounted frontend public directory; outside Docker the default is backend/public. The frontend uses BACKEND_URL=http://backend:5000; local Vite defaults to localhost:5000. Polling watch modes support Windows bind mounts. DATABASE_URL, JWT_SECRET, PORT and FRONTEND_ORIGINS configure backend behavior. Compose uses development credentials/secrets and no database readiness health check. The backend and frontend mount their source directories but keep an anonymous `/app/node_modules` volume, so dependency changes need `docker compose up -d --build --renew-anon-volumes`; the host `backend/node_modules` must be installed separately with `npm ci` for host-side runs.

Production must serve the SPA/build plus the same-origin authenticated API/asset routes, preserve Range and cookie headers, configure HTTPS/Secure cookies/origins/secrets, and never expose PUBLIC_DIR through a separate static server. Vite preview is a verification server, not the production deployment architecture.

## 13. Verification and remaining limits

Current checks include TypeScript/Vite build, ESLint, 35 viewer helper tests, 6 model-format tests, 75 backend unit tests, 183 database-backed integration tests (15 need MinIO, and 4 of those also ClamAV) and 44 self-contained browser tests that run in Chromium, Firefox and WebKit. Browser QA covers teacher/student flows, native media, OBJ viewing/label movement, permissions, programme filtering, timed MCQ submission/history/review and keyboard dialog behavior. Exact evidence, counts and scope are in testing_log.md.

The Viewer route is lazy-loaded: the current build separates a 331.82 kB initial JS bundle from a 785.73 kB `three` chunk. Remaining limits include the viewer chunk size warning, incomplete general API response typing, core flows checked in Chromium, Firefox and WebKit for all four programmes but real Safari is manual, no GPU/concurrency performance certification, no binary USDC/USDZ compatibility matrix, and labels are not embedded in downloaded model files (they leave through the annotation export; see `3d_model_tools.md`). Documented current behavior does not waive unmet PRD requirements.


## 14. Session maintenance and recovery operations

maintenance.js runs once at backend startup and hourly with an advisory transaction lock. It closes expired quiz sessions and removes closed quiz/auth sessions after 30 days. `QUIZ_SESSION_LIFETIME_HOURS` accepts 1–168 (default 24); `SESSION_RETENTION_DAYS` accepts 1–365 (default 30). `npm run maintenance` runs the same job manually. Quiz attempts and answers are retained independently. Active question-edit guards include the ten-second submission grace.

`ops/Backup.ps1 -VerifyRestore` pauses the running backend, creates a PostgreSQL custom dump plus teaching-assets tar archive, hashes and row-count manifest, and restarts the backend in a finally block. The optional verification creates a fresh database and separate extracted asset directory; it never replaces live data. The Compose operations profile uses the PostgreSQL tools image with read-only source assets. Backups are ignored by Git and Docker builds and denied by Vite. See README.md for operation and recovery limitations.

22 October follow-up verification: both roles across five pages at 375/768/1440 in in-app Chromium; assigned/shared content enforced through actual API accounts for all four programmes; timed quiz browser submission; revoked-session and expired-session regressions; successful database/file restore with hash and row-count equality. Other browser engines and the complete programme-by-browser matrix remain unverified.


## 15. Viewer reliability follow-up — 22 October 2026

The resource effect is keyed by model ID/file path. Effect Events separate long-lived scene subscriptions from current UI callbacks. Epoch checks reject late model/annotation/editor/move/delete responses after teardown; editor reset invalidates older save completions. Saving a neutral view updates metadata without recreating the scene. Moving annotations temporarily disables conflicting authoring actions.

Canvas picking checks numbered sprites and painted mask hit targets before annotation visuals. Hidden annotations cannot be selected from the canvas. Orbit/pan drags are distinguished from deliberate clicks. Drawing tracks a primary pointer with capture, handles cancellation/lost capture/window blur and clears preview state on teardown. Straight or nearly collinear region gestures are rejected instead of storing invisible fills.

Container ResizeObserver updates the camera and renderer alongside the window resize listener. Default framing fits the bounding sphere to the narrower horizontal/vertical field of view and scales clipping/distance limits to model size. Explicit camera reset consumes residual OrbitControls damping before applying the pose; focusing an annotation retains the requested target. Saved teacher neutral views remain explicit camera poses.

Cleanup additionally releases decoded ImageBitmaps and skinned-model skeleton buffers, deduplicating shared resources, and explicitly releases the WebGL context after renderer disposal. Thumbnail capture occurs after the animation loop's render. Empty models/WebGL creation failures show visible errors; model/annotation loading has status feedback and disables authoring until ready. Annotation validation/save failures are inline; neutral-view/delete/projection feedback uses accessible toasts.

Numeric framing and annotation-translation helpers own no scene state. A disposable backend/tests/viewer-fixture.js supplies embedded checker-textured glTF with transformed meshes, an OBJ comparison, stored region, linked video and two roles. All generated records/files were cleaned after verification. See testing_log.md for actual browser coverage and limits.


## 16. Accessibility and request-state follow-up — 22 October 2026

`hooks/useResource.ts` owns page-local asynchronous read state, manual reload and optional programme scope. Stable loaders are supplied with useCallback; effect cleanup ignores late responses, and a loader/scope/revision mismatch hides stale data immediately. The empty/reset value is stable for the resource lifetime. Data stays local to the page; no additional global context was introduced. Main lists, dashboard data, quiz history/favourites, video favourites/link choices, programme choices, question bank and video metadata use this boundary. Mutations keep their existing endpoints and update/reload the relevant local data.

`components/RequestState.tsx` separates loading status, persistent read failures with manual Try again, and successful empty content. Retry never replays a mutation. After a retry, keyboard focus returns to the main/dialog region on success or to the retry control on failure. Failed dashboard reads show unavailable values instead of misleading zero counts; failed lists do not claim there is no content. Quiz draft finalization/discard failures keep the editor open with the error.

The API client shares response handling for JSON and binary requests. ApiError carries a client-side status, preserves useful 4xx validation messages, gives readable network/5xx/invalid-JSON messages and expires stored identity for protected 401s, including downloads. Authentication failures do not clear an existing session automatically; Login distinguishes invalid credentials from service failures.

Dialog applies reference-counted inert state to background DOM branches and locks body scrolling, restoring original state when the last relevant modal closes. It retains focus trapping, Escape callbacks, heading association and connected-trigger focus restoration. Layout supplies skip-to-main, route-change focus, current-page semantics and an Escape-closeable mobile navigation region with a stable controls target. Form labels/control names, pressed states and announced errors are explicit; global focus rings include custom focusable cards, inputs and textareas. Reduced-motion preferences suppress decorative animation/transitions.

This pass improves usability without claiming WCAG certification. Real screen-reader, contrast, captions/transcripts and complete cross-browser accessibility verification remain open. Backend routes, schema, storage formats and account access policies are unchanged.


## 17. Screen-reader semantics and compatibility evidence — 22 October 2026

`RouteAnnouncement` stays mounted inside BrowserRouter. It supplies page-specific document titles and a polite, atomic status region for SPA navigation, including auth and model/video detail pages. Layout retains its route-change main focus behavior. Login and Register expose named main landmarks; the registration password requirement is associated through aria-describedby. The annotation list exposes expanded and pressed states, and the selected annotation details are a named region available independently of the WebGL canvas.

New checks passed in the connected in-app Chromium browser: login/register titles and landmarks, authenticated dashboard/viewer titles, keyboard annotation selection, selected state, named details region and collapse state. Build and lint passed. These are accessibility-tree/DOM/keyboard checks, not spoken-output verification. Windows Chrome and Edge exist but are not connected to the browser-control interface; Firefox and NVDA were not found in their checked standard installation paths. Native app control is unavailable in this session. Safari requires a supported Apple environment. Consequently real screen-reader and four-browser acceptance remain pending, with concrete procedures and evidence requirements in accessibility_compatibility.md. No requirement has been removed or marked passed without execution.


## 18. Automated browser and accessibility verification — 22 October 2026

`playwright.config.mjs` defines installed stable Chrome/Edge channels plus downloaded Playwright Firefox/WebKit projects. The host runs the suite against the local Docker app with one worker. `tests/browser/setup.mjs` creates disposable role/content fixtures; teardown verifies the run's ownership stamp before removal. Backend fixture setup now refuses an existing manifest, and optional cleanup stamps prevent deleting another run's fixture. No production schema, seed or endpoint changed.

`tests/browser/accessibility.spec.mjs` combines actual UI workflows with axe WCAG 2 A/AA and 2.1 A/AA tagged audits. It checks public auth, both roles across five sections in light/dark themes, keyboard dialog isolation/return focus, compact navigation and skip-to-main, viewer geometry/annotation/video feedback, MP4 playback where supported, keyboard MCQ submission/results and read-error recovery. Browser binaries, temporary identities and raw reports/traces are ignored by Git/Docker, excluded from ESLint and Vite polling, and blocked by Vite's file-serving deny rules. `test:browser:summary` exports sanitized outcomes and manual-review rule IDs; raw reports remain private local artifacts.

Axe identified low-contrast secondary text; the shared slate-400/dark-slate-500 usage was strengthened to slate-600/dark-slate-400 in affected pages/viewer panels. WebKit keyboard testing identified the skip link's need for explicit tabindex=0. The suite waits for the actual dashboard render before starting keyboard checks and invokes modal/quiz actions through keyboard events. Downloaded browser/report directories initially overwhelmed the Windows bind-mounted polling watcher; explicit watch exclusions removed that QA-induced slowdown. Viewer readiness has a bounded 45-second test wait, not a performance guarantee.

Windows Playwright WebKit rejected the fixture's H.264 Main/AAC LC MP4 with NotSupportedError, despite authenticated HTTP 206 delivery. The viewer's visible media-error path is tested there; the separate playback test is explicitly skipped on Windows WebKit. Actual Safari/macOS playback and spoken NVDA/VoiceOver behavior remain unverified. This supersedes the earlier lack of automated browser-engine access; it does not waive PRD NFR-17 or constitute WCAG certification. Dated outcomes are in testing_log.md and verification/browser-accessibility-summary.json.


## 19. English WebVTT caption tracks — 22 October 2026

Migration `backend/sql/010_video_captions.sql` adds nullable `videos.captions_path`. Teachers can attach an optional `.vtt` at video creation, replace it through `POST /api/videos/:id/captions`, or remove it with `DELETE /api/videos/:id/captions`. Server validation requires UTF-8 WebVTT with a `WEBVTT` header and a 2 MiB maximum. Files use UUID names under `PUBLIC_DIR/captions/`; validation or database failure removes newly uploaded files.

The authenticated `/captions/*` asset handler resolves caption ownership to the video row and reuses its programme/publication access policy. Vite proxies that route to the backend; production must do the same and must not publish the storage directory as static content. Standalone and viewer-modal players render a default native English captions track when a path exists. Captions are optional, manually supplied by teachers and English-only; the app does not transcribe or verify them. Unit and database integration coverage includes valid/malformed VTT, authenticated delivery, programme denial, teacher replacement and removal. Fresh cross-browser caption-track coverage is being rerun; actual Safari and spoken screen-reader checks remain environment-dependent.

Dependency audit follow-up: Tailwind CSS v4 now runs through the official Vite plugin with the existing JavaScript config explicitly loaded. Compatible frontend advisories were patched; Nodemon was removed in favor of Node 22 `--watch` because its legacy dependency chain had no safe release. Both frontend and backend `npm audit` report zero vulnerabilities. Build/lint and backend tests pass; the existing Viewer bundle-size warning remains.

## 20. Layered feature modules — 22 October 2026

The backend is a layered modular monolith. The React presentation tier and PostgreSQL/file persistence tier remain unchanged. All existing feature endpoints now follow:

~~~text
React API client
  -> feature routes (paths, role/auth/upload middleware)
  -> feature controller (shared HTTP adapter)
  -> feature service (validation, permissions, workflow, transactions)
  -> feature repository (parameterized SQL)
  -> PostgreSQL
~~~

Feature directories under backend/src/modules are auth, models, annotations, videos, quizzes, assessments, questions, questionBank, resources, favorites, assets, catalog and publicCatalog. Each has matching .routes.js, .controller.js, .service.js and .repository.js files. publicCatalog contains public health/programme reads; catalog contains cross-content programme assignment and shared list filtering. Existing assessment/question-bank entry files are compatibility shims, not duplicate implementations.

Controllers bind named service operations through http/controller.js. The adapter passes a plain input record (body, params, query, user, headers, path and uploaded-file descriptors), rather than live Express objects. Services return plain result records with status, kind, body and optional headers/cookies/file information. The adapter applies those results to Express, including JSON/CSV exports, cookies, sendFile and download error callbacks. This intentionally keeps the existing HTTP result contract in the application layer; it is not a completely transport-independent domain model. SQL lives in repositories, while services own transaction connection lifetimes, locks, commit/rollback decisions and release. There is no ORM or new runtime dependency.

Authentication/token extraction and shared read/download predicates remain in access.js; its live-session lookup delegates to auth.repository.js. middleware/contentAccess.js delegates content/attempt lookups to catalog.repository.js. middleware/roles.js owns teacher/student gates. middleware/uploads.js owns Multer disk configuration and failed-response cleanup. storage.js retains file validation/path/dependency utilities. Services still coordinate filesystem effects directly; a separate domain/entity model remains future work. Operational maintenance remains in maintenance.js with its existing SQL.

Public routes register before the /api authentication/content gate. All other features register after it, and file routes explicitly authenticate. Existing route paths, payloads, status codes, role/programme/download policies, cookie behavior, quiz transaction semantics and database schema are preserved. server.js remains the npm/Docker entry point and starts maintenance only when executed directly; importing app.js or server.js does not open a listener or schedule maintenance. No frontend migration or database migration is required.

Verification for this refactor is recorded in testing_log.md. Existing product gaps and browser/accessibility limitations elsewhere in this document remain applicable.

## 21. Administrator role — 23 October 2026

`user_role` gains `admin` (`backend/sql/015_admin_role.sql`). `requireAdmin` in `middleware/roles.js` now guards every `/api/users` route and `/api/audit-log`; teachers receive 403. `users.service` accepts `student`, `teacher` or `admin`, refuses self-demotion/disabling of an admin, and keeps at least one active administrator (the same guard protects self-deletion in `profile.service`). `GET /api/dashboard` returns `{ role: 'admin' }`. Public registration still allows only student/teacher; administrators are created with `backend/scripts/create-admin.js` (creates or promotes by email) or by another administrator under Users.

The frontend `Role` type includes `admin`. `ProtectedRoute` accepts one role or a list and sends other roles to their own home (`/admin/users` for administrators, `/dashboard` otherwise). Learning routes (dashboard, 3D viewer, videos, quizzes, library, search, announcements) are limited to students and teachers; `/profile` is open to all roles and `/admin/users` is admin-only. For administrators `Layout` shows only the Users link, hides search, the programme selector and the announcements bell, and `Breadcrumbs` has no dashboard root. The teacher dashboard no longer links to Users. The integration suites set `DISABLE_RATE_LIMIT=true` in-process because they sign in more often than the 10-per-15-minute login limit allows. Remaining gaps: administrators cannot see learning content, and there is no in-app way to create the very first administrator; use the script.

Video resume: `user_activity.position_seconds` (`backend/sql/016_video_progress.sql`) stores each student's last playback position. `GET /api/videos/:id` returns `resume_position` for students and `PUT /api/videos/:id/progress` saves it. `VideoPlayer.tsx` seeks to it on `loadedmetadata`, then saves on pause, end, every 10 s while playing, on `pagehide` and on route change (keepalive request); within 2 s of the end the position resets to 0. Position is per video, not per device session. Gap: teachers/admins get no resume, and the dashboard card does not show the saved time.

Favourites and download control: students can favourite 3D models (gallery cards) and library items (rows) as well as videos and quizzes. `components/content/useFavorites.ts` loads the student's ids for one type and toggles via `/api/favorites`; `components/FavoriteButton.tsx` is the shared heart. `favorites` accepts `model` and `resource` (migration 017, with deletion triggers), and the dashboard lists all four kinds. Videos and Quizzes keep their own inline favourite code. For teachers, `ContentSettings` replaces the Enable/Disable downloads buttons with one Enabled/Disabled select that saves on change (`PATCH /models/:id/download-permission`). Gap: the dashboard resource favourite links to `/library` rather than the item.

Dashboard favourites: each card is a `FavoriteCard` (link plus sibling heart button, since a button cannot nest in an anchor). Clicking the heart calls `DELETE /api/favorites/:type/:id` and removes the card from local state; failures show a toast and keep the card. Re-favouriting is done from the content pages.

## Redis read caching — 2 November 2026

Both Compose stacks now run a private `redis:7.4-alpine` service. The backend uses the `redis` Node client through `backend/src/cache.js`; `server.js` starts its connection without blocking API startup and destroys it during shutdown. `REDIS_URL` enables Redis; omitting it or setting `CACHE_ENABLED=false` bypasses caching. PostgreSQL remains authoritative and file storage remains local/S3.

Explicit `cachedRead` wrappers in repositories cache only plain rows, before service visibility/programme filtering, pagination and controller ownership shaping. Cached reads are: programme list and name lookup (3600 seconds); model lists/detail, video lists/shared detail, quiz lists and resource lists (300 seconds); annotations for a model (600 seconds); dashboard content counts (30 seconds). `dashboard.service.js` also caches student aggregates per student ID and teacher overview per teacher ID (30 seconds). Recent activity and announcements are still read live. Video resume positions are fetched live and attached to independent copies of shared metadata. Quiz answer-bearing reads are not cached.

Every cache lookup reads the relevant PostgreSQL `cache_versions` UUID first. Migration `023_cache_versions.sql` installs deferred constraint triggers on programmes, content, annotations, users, quiz attempts/answers/questions. They rotate affected versions at commit, once per domain per transaction. A commit-time advisory lock orders version updates; version locks are not held during normal application DML. Rollbacks preserve the old version. Separate statement triggers handle TRUNCATE. This covers writes from services, cascades, ownership transfers and direct SQL. Versioned Redis keys make an in-flight pre-change cache fill unreachable to requests beginning after commit; old entries expire normally. A Redis failure during a write cannot lose invalidation because Redis is not involved in writes.

Cache keys include the domain, generation and SHA-256 of the repository operation/arguments (or aggregate audience/user ID). Each hit/fill returns a separate JSON value. Identical in-process misses coalesce; there is no cross-replica stampede lock. Entries larger than 2 MiB bypass storage. Redis GET/SET waits are capped at 150 ms; failures/corrupt entries trigger database fallback and a five-second local cache cooldown. Offline commands are not queued. Redis reconnects with capped backoff and logs connection errors without URLs/credentials.

Authentication, session revocation/idle expiry, content/ownership guards, activity writes, progress writes, quota checks, quiz transactions, media streaming and HTTP cache policy remain live. The cache does not store tokens, passwords, MFA secrets or file bytes. Redis uses a 128 MiB dataset budget, `allkeys-lru`, a 192 MiB container limit, no persistence, a non-root user and no host port. PostgreSQL version reads and normal guards still run on hits; pagination remains in JavaScript. Domain invalidation is deliberately broad, so writes can lower hit rates. No latency/load improvement has been benchmarked. Search, favourites and announcements are outside this initial implementation. Shared rate limiting was added later (see the Kubernetes section). Flush the disposable Redis database when restoring a PostgreSQL snapshot into a running environment.

Repository tooling: root `.gitattributes` enforces LF for `.githooks/*` and `*.sh`; the commit-message hook is checked out with LF so Bash runs correctly on Windows. This does not change application runtime behavior.

## Redis integration in GitHub Actions — 2 November 2026

The backend job in `.github/workflows/ci.yml` now provisions Redis 7.4 alongside PostgreSQL, with a `redis-cli ping` health check and port 6379 available to the Ubuntu runner. After migrations and the existing unit/integration suites, a dedicated `Redis integration tests` step runs `npm run test:cache` with `REDIS_URL=redis://localhost:6379` and `CACHE_ENABLED=true`. These variables are scoped to that step; existing regression suites keep their previous application lifecycle. The step has a two-minute timeout and failures fail the backend job. Workflow triggers remain pull requests and pushes to main; there is no deployment job or new secret requirement.

## Kubernetes deployment and horizontal scaling — 2 November 2026

`anatolearn/k8s/` holds a Kustomize base and a `production` overlay that run the existing images on Kubernetes as an alternative to `docker-compose.prod.yml`. Compose and the EC2 guide remain supported.

| Compose service | Kubernetes resource |
|---|---|
| Caddy | Ingress (ingress-nginx plus cert-manager), body size 210m, 300 s timeouts, request buffering off |
| web (nginx) | Deployment and Service `anatolearn-web`, HPA 2-6; `k8s/base/nginx-upstream.conf` replaces the image's upstream file (cluster DNS resolver, `anatolearn-backend` Service) |
| backend | Deployment and Service `anatolearn-backend`, HPA 2-8, PDB, rolling update with `maxUnavailable: 0`, readiness on `/api/health`, TCP liveness, 120 s termination grace, `/tmp` emptyDir for upload staging, S3 access through the `anatolearn` ServiceAccount (IRSA) |
| clamav | Deployment and Service `anatolearn-clamav`, HPA 2-4; each replica downloads signatures into an emptyDir |
| postgres, redis | Not deployed. Use managed PostgreSQL and Redis and supply `DATABASE_URL`, `MIGRATION_DATABASE_URL` and `REDIS_URL` in the `anatolearn-secrets` Secret |
| backup loop | CronJob `anatolearn-backup` (`BACKUP_ONCE=true`) |
| startup migrations | Job `anatolearn-migrate`; pods run with `RUN_MIGRATIONS=false` |

NetworkPolicies default-deny ingress and allow ingress controller to web, web to backend, backend to ClamAV (effective only with a policy-enforcing CNI). `TRUST_PROXY=2` still matches Ingress, then web, then backend.

Changes to the application so that several backend replicas behave as one:

- **Shared rate limiting.** `src/rateLimitStore.js` keeps fixed-window counters in Redis (`INCR`, `PEXPIRE NX`, `PTTL` in one transaction) for every limiter in `app.js`, so the documented limits hold across replicas instead of multiplying by the replica count. It reuses the cache's Redis connection (`cache.client()`). If `REDIS_URL` is unset, `RATE_LIMIT_STORE=memory`, `CACHE_ENABLED=false`, or Redis is not ready or errors, it falls back to a per-process `MemoryStore`, so limits are never disabled but become per-pod. Each limited request now costs one Redis round trip.
- **Database pool.** `DB_POOL_MAX` (default 10) sets the pool size per replica. Keep replicas x `DB_POOL_MAX` below PostgreSQL `max_connections`, or add PgBouncer.
- **Backup script.** `ops/backup/backup.sh` exits after one dump when `BACKUP_ONCE=true`.

Already replica-safe and unchanged: JWT plus `auth_sessions` rows in PostgreSQL, S3 asset storage, PostgreSQL-versioned Redis cache keys, advisory-locked migrations and session maintenance.

Remaining gaps: the manifests are built with kustomize and schema-validated in CI by `ops/validate-k8s.sh` (kubeconform, strict, Kubernetes 1.28 and 1.31, base and the production overlay, 23 resources each; T062), but were never applied to a cluster. No load test was run, so HPA targets, replica counts and resource requests are starting points. PostgreSQL connections and upload/video traffic through the API are the likely limits before pod count is. Cache stampede protection is still per process. The nginx server config is shared: `ops/nginx.conf` includes `/etc/nginx/upstream.conf`, which holds only the API address and DNS resolver. The image bakes in `ops/nginx-upstream.conf` (Docker DNS); the web Deployment mounts `k8s/base/nginx-upstream.conf` (cluster DNS) over it. The Kubernetes upstream file uses a hostname resolver (`kube-dns.kube-system.svc.cluster.local`), which has not been tried in a real cluster. Workflows `kubernetes.yml` (renders both kustomizations, validates them with kubeconform 1.31, checks the Compose nginx config with `nginx -t`) and `images.yml` (builds the backend, web and backup images; publishes them to GHCR tagged with the commit SHA on pushes to main) were added and have not yet run on GitHub. There is no automated deploy step. A local (minikube/kind) overlay is not provided because production mode requires HTTPS origins and S3 storage.

## Spec Kit and agent policies — 6 December 2026

The repository now has GitHub Spec Kit initialised for Claude Code (`.specify/` templates and scripts, `.claude/skills/speckit-*`, plus the `bug` extension) and the modular agent policies from the Spec-template repository in `.agent/policies/` and `.agent/prompts/`. No application behaviour changed in these steps.

`StudyModeControls.tsx` now derives its remembered label sides during render instead of in an effect (same hysteresis rule, no cascading render); see `docs/testing_log.md`.

Later the same day the root `Agents.md` was replaced by the Spec-template `AGENTS.md` (the file was renamed, so there is no case-only duplicate on Windows or macOS). The project-specific rules it used to hold now live in `.specify/memory/constitution.md` (principles, stack constraints, the "update `docs/Architecture.md` after every change" documentation rule, authorship) and in `CLAUDE.md`. The constitution (v1.0.0) and a baseline specification, `specs/001-anatolearn-platform/spec.md`, derived from `docs/PRD.md`, now exist; `.specify/feature.json` points at it. The spec carries all 93 PRD requirement IDs unchanged, adds `FR-AC-*`/`FR-ADM-*` for the confirmed account and administrator policies, and does not claim any requirement is implemented. Two success criteria (model load time, concurrent students) are open clarifications. Still outstanding: `/speckit-clarify`, `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` to measure the code against the spec; no `plan.md` or `tasks.md` exists yet, so the task-status rules in `AGENTS.md` have nothing to update.

The owner answered the two open clarifications on 6 December 2026 (a standard model is up to 50 MB and should load in 1 second; the platform should account for about 1,000 concurrent students), so the spec has no `[NEEDS CLARIFICATION]` markers. `/speckit-plan` then produced `plan.md`, `research.md`, `data-model.md`, `contracts/api-routes.md` and `quickstart.md`, and `/speckit-tasks` produced `tasks.md` (42 tasks, 2 checked). Findings recorded there: assets are served `Cache-Control: private, no-store` with a database ownership lookup per request and no load or load-time measurement exists, so SC-006 and SC-007 are unmet-or-unknown; the 1 s target for 50 MB needs about 400 Mbit/s and its measurement point is an open owner decision; TypeScript `strict` is off; the Chrome/Edge/Firefox/Safari and four-programme matrix, the viewer teardown evidence and the database-backed, browser and e2e suites have not been run in this work.

## Performance benchmarks — 6 December 2026

`anatolearn/tests/performance/` adds two benchmarks that are not part of CI: `npm run test:perf` (`playwright.perf.config.mjs`, model load time on a first and a repeat visit, optional bandwidth throttling) and `npm run test:load` (dependency-free Node script for N concurrent students, with `load/seed.mjs` to create and remove the accounts and sample files). No application code changed. First results (see `docs/testing_log.md`): a 50 MB model takes 1.4 s to show on localhost and is not faster on a repeat visit because assets are served `no-store`; one backend process on a shared 4-CPU machine could not sustain 1,000 students (sign-in median 13.7 s, 1.85% connection timeouts). The spec targets (SC-006: 1 s on a first visit; SC-007: about 1,000 students, half loading media) are therefore unmet or undemonstrated; remaining work is tracked in `specs/001-anatolearn-platform/tasks.md` (T026-T033).

On 6 December 2026 `docs/PRD.md` was amended at the owner's direction: Amazon S3 is the confirmed storage platform (the existing `STORAGE_DRIVER=s3` driver now matches a requirement rather than a deferred one) and NFR-7 and NFR-8 carry the measured targets (50 MB source, 1 second on a first visit for the delivery copy on a 500 Mbit/s, 20 ms, GPU reference setup; about 1,000 concurrent students). The current implementation does not yet meet either target: assets are served `no-store` with no compressed delivery copy, and no staging load test exists. See `specs/001-anatolearn-platform/` for the plan and tasks (T026-T033, T043-T046).

Decision recorded 6 December 2026 (not yet implemented): with S3 storage, models, videos and captions will be delivered through short-lived presigned S3 links issued by the API after the existing access checks, instead of the API streaming every byte; downloads stay API-streamed. The current implementation is unchanged: `modules/assets` still streams files through the API with `Cache-Control: private, no-store`. Plan and tasks: `specs/001-anatolearn-platform/plan.md` ("Decision: S3 delivery path"), T047 and T048.


## Presigned S3 delivery — 6 December 2026

Implements the decision above. `GET /api/assets/link` (`modules/assets`) authorises once (same role, programme and publish checks as the streaming route) and, with `STORAGE_DRIVER=s3`, returns a presigned GET link for one model, video or caption object (`storage.presignGet`, `assetLinks.js`: models and captions 120 s, video 900 s, clamped to 10-3600 s, configurable by `ASSET_URL_TTL_SECONDS` and `ASSET_VIDEO_URL_TTL_SECONDS`, checked at start-up). Local storage, legacy glTF companions and other folders get the API path back and keep streaming, so they are still checked by the API. Downloads are unchanged. The frontend resolves links through `src/api/assetLinkResolver.ts` (cache with a 20 s safety margin, in-flight de-duplication, fallback to the API path); the viewer, quiz 3D question and both video players use it, and video refreshes an expired link and resumes at the current time (up to 3 times). The nginx CSP takes the bucket origin from `ops/nginx-asset-origin.conf` (`k8s/.../nginx-asset-origin.conf` on Kubernetes) and the bucket needs a CORS rule (`docs/Deployment.md`). Accepted trade-off: a link copied within its lifetime works until it expires, and presigned links are not cached across visits.

## Asset caching, ownership cache and delivery copies — 6 December 2026

**Revalidated caching (T026).** Authorised asset responses streamed by the API (local driver, legacy glTF companions, other files; presigned S3 links are separate) now send `Cache-Control: private, no-cache` with ETag and Last-Modified instead of `no-store`. The browser keeps the file but asks again on every use; the API re-runs the access checks and answers 304, so the bytes are not re-sent but removed access is refused at the next request. No `max-age` is used on purpose (it would let a browser keep showing unpublished content), and nothing is `public`. With S3 storage `sendObject` passes `If-None-Match` to S3 and relays ETag/Last-Modified/304.

**Owner lookup cache (T027).** `assets.repository.findAssetOwners` and `listGltfModels` are served from Redis through `cachedRead` in the `catalog` group (300 s TTL). Models, videos and resources bump that group's version in the transaction that changes them, so unpublishing or reassigning content takes effect at commit; the TTL only bounds memory. The per-user `canRead` check still runs on every request. Without Redis the query runs as before.

**Delivery copy (T028).** Migration 026 adds `models.delivery_path`, `delivery_size`, `delivery_format`. After a GLB upload, `modules/models/models.delivery.js` reads the original, `modelOptimizer.js` (dedup, prune, weld, quantise, EXT_meshopt_compression via glTF-Transform) builds the copy in a worker thread, one job at a time per process, and the copy is stored as `<name>.delivery.glb`. It is kept only if at least 5% smaller; otherwise, for other formats, files over `MODEL_OPTIMIZE_MAX_MB` (default 100), failures or timeouts (`MODEL_OPTIMIZE_TIMEOUT_MS`, default 120000), the model has no copy and the upload still succeeds. The original stays for downloads. The copy is readable under the model's own access rules, counts towards upload quota (`file_size + delivery_size`), is protected from orphan cleanup, and is deleted with the model. `npm run optimize:models` builds copies for existing models. Textures are not recompressed. **Nothing serves the copy yet:** the viewer still loads the original until T029 adds the Meshopt decoder.

## Viewer loads the compressed delivery copy — 6 December 2026

`src/api/modelSource.ts` decides what to load: for a GLB model with `delivery_format = 'glb-meshopt'` the delivery copy first, then the original; `loadFirstAvailable` moves to the next source when one fails (network, access, decode), so an optimisation problem never blocks viewing. `src/components/viewer/gltfLoader.ts` creates the `GLTFLoader` with three.js's Meshopt decoder (WebAssembly; KHR_mesh_quantization is native), used by `pages/Viewer.tsx` and `components/quiz/ThreeDQuestion.tsx`. Uncompressed models, OBJ and USDZ load as before. Each source still goes through `resolveAssetLink`, so S3 deployments fetch the copy through a presigned link. Downloads are unchanged and return the original. Saved annotations refer to meshes by their position in the scene, so `modelOptimizer.js` now rejects a copy whose per-mesh triangle layout differs from the original, and welding merges only identical vertices (tolerance 0). `ops/nginx.conf` adds `'wasm-unsafe-eval'` to `script-src`; without it the browser refuses to start the decoder (checked in Chromium: blocked under the old policy, working under the new one), and the viewer would fall back to the original every time.

## Analyze and converge — 7 December 2026

`/speckit-analyze` and `/speckit-converge` were run over the spec, plan, tasks and data model (task T038). No constitution conflict was found, the route contract (109) matches the registered routes, and `data-model.md` now names migrations 001 to 026. Phase 11 of `tasks.md` (T049 to T053) lists the remaining gaps: label embedding in downloads, a quiz question whose 3D model is unpublished, the WebKit `/api/programs` failure, spec wording on the download flag and administrator access, and a repeat of this check after the open tasks close. No application behaviour changed.

## Quiz start with an unavailable 3D model (T050) — 7 December 2026

`POST /api/quizzes/:id/start` now refuses (409, clear message, no session) when a 3D question's model is unpublished, deleted or outside the student's programme, using the shared `canRead` rule. Sessions already started keep their snapshot. Test: `contentConsistency.integration.test.js`.

## Download flag and administrator access, as built (T052) — 7 December 2026

The spec now states what the code does: the per-model download flag governs the download endpoint (the original file); the viewer streams the readable model or its compressed copy to anyone allowed to read it. Administrators have no programme, so programme-assigned content answers 404 for them while published shared content passes the read rule (writes stay teacher-only). Pinned by `contentAccessSemantics.integration.test.js`. No application behaviour changed.

## Labels in downloaded GLB files (T049) — 7 December 2026

`GET /api/models/:id/download` now writes the model's labels into a GLB's own JSON (`extras.anatolearn`) through `src/glbLabels.js`, leaving geometry, textures and existing metadata untouched; other formats and unlabelled or oversized GLB files are sent as uploaded (`DOWNLOAD_EMBED_MAX_MB`, default 100). `http/controller.js` gained a `buffer` response kind for it. FR-48 is therefore met for GLB; the remaining formats use the JSON/CSV export. Tests: `glbLabels.test.js`, `modelDownloadMetadata.integration.test.js`.

## Second analyze and converge pass — 7 December 2026

Re-run after T049 to T052 (task T053): no constitution conflicts and no stale statements; one new task, T054, for an end-to-end test of the SC-004 teacher journey. The remaining open tasks need Docker, a GPU, a staging deployment or an owner decision. No application behaviour changed.

## Teacher journey test (T054) — 7 December 2026

`tests/e2e/teacher-journey.spec.mjs` runs the SC-004 journey in a browser (upload a model, place a label, upload and link a video, publish, then a student finds and plays it), in the self-contained e2e suite in all three engines. No application behaviour changed.

## Question bank and materials checks (T040) — 7 December 2026

Two tests pin the question bank (private per teacher, ordered by body system, independent copies) and teacher materials by programme. The check found and fixed two server gaps: a 3D question can no longer be saved to the bank or drawn from it (a copy lost its model and crashed quiz start), and a body system over 100 characters is refused with 400 instead of a database error. Tests: `questionBank.integration.test.js`, `libraryMaterials.integration.test.js`.

## Usability and visual pass (T041) — 7 December 2026

`tests/e2e/visual-pass.spec.mjs` runs the main pages at 375, 768 and 1440 px in both themes for both roles (no sideways scroll, same navigation, axe, console errors, focus indicators) and measures text on the viewer's translucent panels against the worst backgrounds (lowest 5.16:1). It led to two layout fixes: the programme selector no longer clips the programme name on phones (`Layout.tsx`) and the Models header wraps like Videos and Library (`ModelGallery.tsx`).

## Import sources (T042) — 7 December 2026

`middleware/uploads.js` refuses files by extension and now answers with `unsupportedModelMessage(ext)`: archives get Sketchfab advice (upload the single GLB or OBJ, or unzip), other 3D formats are told to export to GLB, `.uasset` keeps its existing message, and anything else gets the generic message. `storage.validateModel` ignores a byte order mark at the start of a glTF and accepts OBJ faces with relative (negative) indices. Both changes were found by feeding the validator files shaped like those from Sketchfab and Windows tools. The supported-source table is in `docs/3d_model_tools.md`.

Selects get an outline, not a ring, for keyboard focus (`src/index.css`), because WebKit draws no box-shadow on a native select (T051).
