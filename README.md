# AnatoLearn

A web-based interactive 3D anatomy learning platform for health science education, developed for SIT's Health and Social Sciences Cluster (ITP Team SE_12).

## Overview

AnatoLearn lets students explore labelled 3D anatomical models directly in the browser, watch linked educational videos, and test their knowledge with self-assessment quizzes. Teachers can upload models, place and manage anatomical labels, link videos to specific structures, and build quizzes — all through a role-gated interface (Student / Teacher).

## Team

| Name | Role | Responsibility |
|---|---|---|
| Wong Hoi Young Ryan | Member A | Frontend, 3D model rendering, interaction controls, label visualisation, video playback |
| Timothy Jeremy Tay | Member B | Backend APIs, authentication, database, metadata handling, system integration |
| Natalie Chia Shuxian | Member C | Content management, educational video management, quiz implementation, content testing |
| Thian Yu Xuan Raynard | Member D | Download/export support, metadata export, storage architecture, compatibility testing |

**Industry Supervisor:** Dr. Suresh (SIT, Health and Social Sciences Cluster)
**Academic Supervisor:** Nisha Jain

## Tech Stack

- **Frontend:** React 19 + TypeScript, built with Vite
- **Styling:** Tailwind CSS (custom fonts: DM Sans for display text, IBM Plex Sans for body text)
- **Routing:** react-router-dom v7
- **3D Rendering:** Three.js (see rationale below)
- **Icons:** lucide-react
- **Backend:** Express 4, PostgreSQL 16 through pg, JWT/bcrypt authentication, Multer uploads and local static-file storage

## Getting Started (Local Setup)

### Prerequisites
- Node.js (LTS recommended)
- npm
- Docker Desktop, for the full frontend/backend/PostgreSQL stack

### Installation

```bash
# from the repo root
cd anatolearn

# install dependencies
npm install

# start the local dev server
npm run dev
```

The app will be available at the URL Vite prints in the terminal (typically `http://localhost:5173/`).

### Full Docker setup

```bash
# from the repo root
cd anatolearn

# build and start frontend, backend, and PostgreSQL
docker compose up --build
```

The PostgreSQL service creates the `anatolearn` database automatically and runs the SQL scripts in `backend/sql` on first startup:

- `001_schema.sql`
- `002_seed.sql`
- `003_add_users.sql` through `010_video_captions.sql`

These scripts are mounted read-only into `/docker-entrypoint-initdb.d`, which the official PostgreSQL image runs only when the database volume is empty. If a local `postgres_data` volume already exists, Docker keeps the existing database and does not rerun the init scripts. For a clean development reset:

```bash
docker compose down -v
docker compose up --build
```

Only use the volume reset command when local database contents can be deleted. It also removes any administrator account, so create it again afterwards (see below).

If the backend crash-loops with `Cannot find module '<package>'` after a dependency change, the container's anonymous `/app/node_modules` volume is stale (it is created once and kept, and the bind mount does not replace it). Recreate it without touching the database volume:

```bash
docker compose up -d --build --renew-anon-volumes
```

To run the backend directly on the host, install its dependencies from the lockfile first: `cd backend && npm ci`.

### Create an administrator account

Only administrators can open the **Users** page, manage accounts and read the audit log; teachers cannot. Public registration only creates students and teachers, so the first administrator is created from the command line. Run this from the `anatolearn/` folder while the Docker stack is up:

```bash
docker compose exec -e ADMIN_PASSWORD='Choose-A-Password-1' backend node scripts/create-admin.js "Your Name" you@example.com
```

- Replace the password, name and email. The password must be 8-72 characters with an uppercase letter and a number. It is read from `ADMIN_PASSWORD` so it does not appear in shell history or the process list.
- If an account with that email already exists, it is promoted to administrator and signed out everywhere. Leave `ADMIN_PASSWORD` unset to keep its current password.
- Sign in at `http://localhost:5173/login`. Administrators land on **Users**, where they can create more administrators, teachers and students, unlock accounts, reset passwords and read the audit log. They have no learning pages.
- Teachers register themselves with `TEACHER_INVITE_CODE` (default `dev-teacher-code` in local Docker).
- For local development, `admin@example.com` is a convenient email. Never reuse a development password on a deployed system; use a strong, unique password there (see `Deployment.md`).

### Other useful commands

```bash
npm run build     # type-checks and builds a production bundle
npm run preview   # locally preview the production build
npm run lint      # run ESLint
```

## Framework Decisions

### 3D Rendering: Three.js



## Project Structure

```
anatolearn/
├── src/
│   ├── assets/          # Static assets (images, etc.)
│   ├── components/     # Shared components (Layout, ProtectedRoute, etc.)
│   ├── context/         # React context (AppContext — role/program state)
│   ├── pages/           # Route-level pages (Dashboard, Viewer, Videos, Quizzes, Library, Login, Register)
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css
├── public/
└── package.json
```

Project-wide and application documentation live in the repository-root `docs/` directory.

## Documentation Index

- [`database_schema.md`](./database_schema.md)  — database schema (pending, see Task 1.2)
- [`storage_structure.md`](./storage_structure.md)  — file storage structure and formats (pending, see Task 1.4)
- [`api_endpoints.md`](./api_endpoints.md) — API route reference *(pending, see Task 1.3)*
- [`testing_log.md`](./testing_log.md)  — browser/compatibility test records
- [`3d_model_tools.md`](./3d_model_tools.md) — 3D model generation tooling notes *(pending, see Objective 6 / shared responsibility: sourcing open-source 3D model generation software)*

## Viewer refactor on optimizingViewer (21 Oct 2026)
The Viewer uses a single interaction mode (view/point/highlight/region), typed annotation records/payloads/drafts, and a data-only useViewerContent hook. Shared domain types live in src/types/anatomy.ts; components/viewer/types.ts re-exports them for compatibility. Annotation conversion and draft updates are pure helpers. Scene mutation and resource ownership remain in Viewer.tsx; the earlier annotationVisuals controller has been folded back into the Viewer to follow project architecture. Projection helpers receive plain camera snapshots, and draggable panels report drag state through callbacks instead of receiving OrbitControls. Role-gated UI reads AppContext directly.
Model requests ignore responses after navigation. Scene cleanup cancels render/thumbnail frames and disposes model geometry/materials/textures, including late GLTF results. Annotation saving uses a shared payload/material-update path, blocks duplicate submissions, catches create/edit failures, and ignores scene updates after navigation. Model API-loading failures and invalid route IDs have visible messages. GLTF asset failures retain the existing console reporting.
Run `npm run test:viewer` for 10 focused Node regression tests (Node 22 with experimental type stripping; the Docker Node 22 runtime supports this). `npm run build` passes. Focused ESLint has no errors and two inherited Viewer effect-dependency warnings. A large production bundle warning remains. No API endpoints, database tables, or storage formats changed.

### Smaller Viewer entry point (21 Oct 2026)
Viewer.tsx has been reduced from the previous working refactor's 1,413 lines to 1,167 lines (246 fewer, about 17%). It now delegates annotation form state, validation, save locking and API persistence to useAnnotationEditor, and UI composition to ViewerOverlay. Overlay-local state owns list expansion and linked-video dialogs. createAnnotationBadge paints the numbered canvas badge while the actual Three.js texture stays owned by Viewer. Shared hit-target cleanup removes duplicated disposal code. No scene objects are passed to these extracted modules; Viewer keeps raycasting, model/camera operations and resource disposal.
Build and all 10 Viewer regression tests pass. Focused lint has no errors and the same two Viewer effect-dependency warning sites (one now also lists the captured editor controller). Browser checks cover edit/save/cancel, projected highlight creation, linked video, list collapse/expand, student controls and canvas removal on navigation. Changes are organizational, with no API/database changes or demonstrated rendering-speed improvement.

### Viewer under 1,000 lines (21 Oct 2026)
Further reduced Viewer.tsx from 1,167 to 972 lines (195 fewer). loadViewerAnnotations coordinates typed API records, sequential rendering callbacks and persistence of newly generated geometry caches. It receives only plain annotations/callbacks, never a scene or renderer. Neutral-view persistence lives in useViewerContent; deletion persistence lives in useAnnotationEditor. Viewer reuses one camera-application method and one selection matcher, and synchronizes a single mode ref instead of three derived boolean refs. Scene creation, raycasting, rendering, camera changes and cleanup stay in Viewer.tsx.
`npm run test:viewer` now has 16 passing tests, adding loading-order/cache-reuse, canceled/stale response, mid-cache cancellation, cache-write failure recovery, load failure and selection coverage. Production build passes. Focused lint retains two Viewer effect-dependency warnings with zero errors. No API/schema or content-storage format changes.

### Viewer drawing/events extraction (21 Oct 2026)
Viewer.tsx is now 859 lines, down from 972 in the previous step (113 fewer). drawingSamples/useDrawingSamples own plain screen/world coordinate samples, mesh indices and preview state; they copy input/snapshot data and retain the original jitter threshold. bindViewerEvents owns only DOM subscriptions and returns a cleanup function. Projected annotation metadata uses a shared factory; visual creation, painted-hit filtering and mesh disposal share local paths. Three.js resources and operations remain in Viewer.tsx. Deferred region generation is canceled/guarded during scene cleanup.
`npm run test:viewer` now passes 21 cases, including sampling, coordinate normalization, event unsubscribe behavior and projected defaults. Build passes. Focused lint has no errors and two existing effect-dependency warning sites, with new callbacks/controllers listed as appropriate. Docker is rebuilt after verification; no API/schema/upload format changes.

### Shared basic annotation rendering (21 Oct 2026)
Viewer.tsx is now 810 lines, down from 859 (49 fewer). basicAnnotationVisuals returns plain rendering descriptions for points and legacy drawings/regions. One local renderer creates and registers their Three.js resources. Model clicks and drawing gestures share canvas normalization and raycasting. Scene objects, resource ownership and disposal stay inside Viewer. This reduces duplication without claiming a rendering-speed improvement.

### Final Viewer consolidation (21 Oct 2026)
Viewer.tsx is now 760 physical lines, down from 810 (50 fewer). Scene insertion and collection registration share one typed local helper; annotation hotspots and hit targets use consolidated construction and metadata assignment; plain anatomy points use one Vector3 conversion path; annotation focus and neutral-view restoration share camera synchronization. Every Three.js object is still created, owned and disposed inside Viewer.tsx.

## Current architecture and design reference (21 October 2026)

The repository-wide [Architecture.md](Architecture.md) documents the implemented React/Express/PostgreSQL system, routes, contexts, authentication, API/storage boundaries, quiz grading and modular viewer. [design.md](design.md) records the current light/dark slate-and-blue theme, page layouts, viewer overlays and source-defined responsive behavior. [PRD.md](PRD.md) defines product requirements and acceptance criteria, while [coding_guidelines.md](coding_guidelines.md) defines engineering conventions. These documents distinguish current implementation from requirements and known limitations; the historical viewer refactor entries below describe earlier snapshots.

The backend starts in `backend/src/server.js`; `backend/src/app.js` composes Express middleware and feature modules under `backend/src/modules/`. Each feature separates routes, controllers, services and SQL repositories, using `pg`, JWT/bcrypt authentication and Multer uploads. Docker runs PostgreSQL 16 and Node 22 development services. Registration returns an account and redirects to Login; Login returns the bearer token and user. Frontend role comes from that user response, and programme selection filters lists; backend student access remains scoped to the authenticated account programme and shared content. `npm run test:viewer` currently defines 22 focused cases; earlier test counts in this document are historical.

## Documentation ownership (21 October 2026)

Root `AGENTS.md` (from the Spec-template repository) defines agent behaviour and the Spec Kit workflow; project principles are in `.specify/memory/constitution.md` and the platform specification in `specs/001-anatolearn-platform/spec.md`. Product/role, visual and QA acceptance obligations are in [`PRD.md`](PRD.md) section 13; detailed engineering rules, core type contracts and the initial-build sequence are in [`coding_guidelines.md`](coding_guidelines.md) section 17. [`Architecture.md`](Architecture.md) remains a description of the current implementation. This reorganisation does not change product scope or resolve existing differences between requirements and code.


## Access, assessments and materials update — 22 October 2026

Apply the additive migration to an existing local database without resetting its volume:

```powershell
Get-Content backend/sql/008_access_and_assessments.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U anatolearn -d anatolearn
docker compose up -d frontend backend
```

The migration has already been applied in this workspace. Existing models begin with downloads disabled. Teachers open a card/row's **Content permissions and settings** to assign its programme, enable model downloads or set a quiz timer (seconds; blank is untimed). Students can access published content for their account programme and shared content. The selected programme further filters lists and counts; it does not grant cross-programme access.

Login now sets an HttpOnly media cookie as well as returning the existing bearer token. Sign in again if an older browser session cannot load images/videos/models. Logout clears the cookie. API and assets use same-origin paths; local Vite proxies to localhost:5000 and Docker uses BACKEND_URL=http://backend:5000. FRONTEND_ORIGINS configures allowed credentialed origins. Polling watchers handle Windows Docker bind mounts. Teaching files are not served/copied by Vite's public directory; production must proxy authenticated asset routes and must never expose the storage directory directly.

Supported uploads: GLB, embedded glTF, OBJ geometry and USDZ models; MP4/WebM video; PDF/DOC/DOCX and PNG/JPEG/WebP materials. Convert multi-file glTF or Unreal UASSET to GLB before upload. Model parser coverage and limitations are documented in [3d_model_tools.md](3d_model_tools.md); storage policy is in [storage_structure.md](storage_structure.md).

Teachers can attach an optional English WebVTT (`.vtt`, UTF-8, up to 2 MiB) caption file during video upload or add/replace/remove it from Edit Video. Learners get a native caption track on standalone playback and linked-video playback. Existing databases must apply migration 010 before the updated backend starts; no data-volume reset is needed.

Teachers save a quiz question to the bank, search/edit its body-system category and import copies into new quizzes. Timed student attempts use server-created sessions; submission/grading are transactional. Existing attempts/active sessions protect quiz questions from modification; create a revised quiz instead. View Results includes graded and pending attempts, and students can review their own answers from history.

```powershell
docker compose exec -T frontend npm run build
docker compose exec -T frontend npm run lint
docker compose exec -T frontend npm run test:viewer
docker compose exec -T frontend npm run test:models
docker compose exec -T backend npm test
docker compose exec -T backend npm run test:integration
```

Integration tests create and clean only isolated temporary records/files; they require the migrated local database. Historical viewer test counts and architecture notes earlier in this file describe older snapshots. Current behavior is documented in [`Architecture.md`](Architecture.md), [`design.md`](design.md) and the latest [testing log](testing_log.md) entry.


## Session lifecycle and backups (22 October 2026)

Existing databases must apply `backend/sql/009_session_lifecycle.sql` after 008 before running this backend. From this directory in PowerShell:

```powershell
Get-Content backend/sql/009_session_lifecycle.sql | docker compose exec -T postgres psql -U anatolearn -d anatolearn -v ON_ERROR_STOP=1
Get-Content backend/sql/010_video_captions.sql | docker compose exec -T postgres psql -U anatolearn -d anatolearn -v ON_ERROR_STOP=1
docker compose exec -T backend npm run maintenance
.\ops\Backup.ps1 -VerifyRestore
```

Migration 009 requires users with previously issued tokens to sign in again. Login sessions expire after 24 hours; logout revokes the current session. Untimed quiz sessions expire after 24 hours by default. Maintenance runs at startup and hourly, removing closed session records after 30 days, while retaining attempts and answers. Optional environment settings: `QUIZ_SESSION_LIFETIME_HOURS` (1–168), `SESSION_RETENTION_DAYS` (1–365).

The backup command briefly stops backend writes and restarts a previously running backend automatically. Keep PostgreSQL running and prevent independent database/file writers during the snapshot. It creates `backups/snapshot-yyyyMMdd-HHmmss/` with database.dump, assets.tar.gz, file hashes and row counts. `-VerifyRestore` creates a separate `restore_snapshot_...` database and `restored-assets/` folder, validates archive/file checksums and compares restored row counts. Existing restore targets are never replaced; a repeat verification requires a new target. The verified clone remains available for inspection and has not been connected to the app.

To verify an existing snapshot, run `docker compose --profile ops run --rm --no-deps operations bash /ops/snapshot.sh verify snapshot-yyyyMMdd-HHmmss` with the real snapshot name and unused restore targets. This is an isolated restore tool; switching production to restored data is a separate maintenance operation. Before any live recovery, invalidate restored login sessions or rotate JWT_SECRET so old backed-up tokens cannot regain access. Backups contain private accounts and teaching content; store them with appropriate host permissions and copy them to protected external storage for disaster recovery. Linux archive permissions do not configure Windows ACLs. This implementation provides on-demand backups, not an unattended schedule or off-site storage.

`responsive-qa.html` is a local development viewport harness; sign in using disposable QA fixtures and inspect pages at 375, 768 and 1440 pixels. The normal production build contains only the application entry, not the harness.


## Viewer reliability verification

Run `docker compose exec -T frontend npm run test:viewer` for numeric framing, annotation translation, drawing, async-loading and event cleanup regressions. The current suite has 26 cases; ESLint has no remaining viewer effect warnings. The production viewer chunk still exceeds Vite's size warning threshold.

For isolated browser checks, run `docker compose exec -T backend node tests/viewer-fixture.js`. It prints disposable teacher/student account identifiers (password `Testing123`) and model IDs. The glTF contains two transformed meshes with an embedded checker texture; the fixture includes a linked point/video and saved projected region. Use `docker compose exec -T backend node tests/viewer-fixture.js cleanup` afterward; cleanup removes only recorded fixture IDs/files and generated thumbnails. A pre-existing fixture manifest must be cleaned before another is created. No production seed or teaching record is changed by setup/cleanup.

Viewer callbacks stay current through Effect Events; model metadata updates preserve the live canvas. Loading/error states and annotation form feedback are visible. Reset handles damping, default framing fits portrait views and the canvas tracks container resizing. Browser/GPU limits are recorded in testing_log.md.


## Accessibility and recovery verification

Docker Desktop can run the app with `docker compose up -d` from this directory. All three development services were running again at the end of this pass. Use `docker compose exec -T frontend npm run test:api` for client error handling and protected download/session regressions, alongside build/lint and existing viewer/model suites.

Main pages now show separate loading, failure/retry and successful-empty states. Dashboard, list and supporting history/favourite reads ignore responses from superseded programme/filter requests. Login distinguishes server outages from invalid credentials; protected download 401s clear expired identity too. Registration waits for available programme choices before submitting; teacher self-registration and assigned-programme/shared student access remain unchanged.

Keyboard users can skip navigation, use the compact menu with Escape, complete named authoring fields and stay within modal dialogs. Background interaction/scrolling is blocked while a modal is open. Read failures persist until retried; quiz draft finalize/discard failures remain visible instead of closing the editor. See testing_log.md for actual verification, including a controlled backend stop/start and keyboard-only quiz submission. The saved error/retry screenshot deliberately shows the simulated outage, not the current service state.


Screen-reader and browser acceptance procedures, current environment limits and an explicit evidence matrix are maintained in [accessibility_compatibility.md](accessibility_compatibility.md). Titles, route status, auth landmarks and annotation selection/expansion semantics have additional Chromium accessibility-tree checks. An accessibility tree does not establish actual spoken output or Firefox/Safari compatibility.


## Automated browser and accessibility checks

The host-side Playwright suite runs against the local Docker app; Node 22+ and Docker CLI access are required. From `anatolearn/`, install with `npm ci`. In PowerShell install the additional engines into the ignored project directory:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD '.playwright-browsers'
npx playwright install firefox webkit
docker compose up -d
npm run test:browser
npm run test:browser:summary
```

Chrome and Edge projects use the installed stable browser channels. `npm run test:browser -- --project=firefox` selects one project; `npm run test:browser:report` opens the HTML report. Tests create disposable teacher/student accounts and published model/quiz/video fixtures through the local backend fixture script, then remove only the recorded fixture in global teardown. Runs use one worker to avoid sharing a student's live quiz session concurrently. A pre-existing backend fixture prevents setup. After an interrupted run, `node -e "import('./tests/browser/teardown.mjs').then(m=>m.default())"` performs ownership-checked cleanup using the ignored local manifest; retain it until cleanup succeeds.

The suite checks auth semantics, five sections for both roles in both themes, modal focus/isolation, compact navigation, viewer annotation/video interaction, keyboard quiz submission/results and simulated read failure/retry. Axe reports use WCAG 2 A/AA and 2.1 A/AA tags. Reports include incomplete/manual-review findings as well as violations; passing automated checks is not complete accessibility certification. WebKit is an engine check, not an actual Safari/VoiceOver run. Test traces may contain temporary authentication data: generated binaries, manifests and reports are ignored by Git/Docker, excluded from lint and Vite polling, and denied by Vite. Do not publish raw traces.

The summary command writes a sanitized, shareable outcome to `verification/browser-accessibility-summary.json`, without raw page HTML, request headers or authentication traces. It retains explicit skipped/limited checks and axe manual-review rule IDs.

## Backend feature modules — 22 October 2026

The backend now uses a layered modular monolith. For a feature change, begin in backend/src/modules/<feature>/<feature>.routes.js, then follow its controller binding to the service and repository. Routes define HTTP paths/middleware, services implement validation and workflows, and repositories own SQL. http/controller.js converts plain service input/result records to Express requests/responses; middleware/ owns shared role/content/upload handling. See Architecture.md section 20 and coding_guidelines.md section 18 for boundaries and current limitations.

Existing npm/Docker commands and API URLs are unchanged; this refactor requires no schema migration or frontend changes. npm test in backend/ now includes HTTP-adapter and layer-boundary checks alongside existing policy tests. npm run test:integration also covers registration, model/annotation exports and additional content-management workflows using disposable records/files.

## Redis caching (2 November 2026)

From `anatolearn/`, run `docker compose up -d --build --renew-anon-volumes redis backend` after pulling this change. This refreshes backend dependencies without removing PostgreSQL data. Normal `docker compose up --build` also starts Redis. Backend startup automatically applies additive migration `023_cache_versions.sql`; no database reset is needed.

Both development and production Compose configure `REDIS_URL=redis://redis:6379`. Redis stays on the Docker network, has no public port and stores disposable data without a volume. To run the API directly on the host, omit `REDIS_URL` to use PostgreSQL alone, or supply a reachable Redis URL. Set `CACHE_ENABLED=false` and recreate the backend to disable caching explicitly.

Cached data includes programmes, content metadata/lists, model annotations and dashboard statistics. Access/session checks and personal video progress stay live. Redis outages fall back to PostgreSQL. See [Architecture.md](docs/Architecture.md) for TTLs and invalidation details.

Verification: run backend `npm test` and `npm run lint` on the host; run `docker compose exec -T backend npm run test:cache` for the dedicated real Redis/PostgreSQL integration test and `docker compose exec -T backend npm run test:integration` for existing application regressions. `test:cache` needs both services and migration 023. Inspect hit/miss counts with `docker compose exec -T redis redis-cli INFO stats`. These counters include all clients and are not a latency benchmark.

GitHub Actions now runs `npm run test:cache` in the backend CI job against health-checked Redis/PostgreSQL services after migrations. The dedicated step enables caching explicitly and needs no repository secrets. It runs on pull requests and pushes to `main`.

## Kubernetes deployment (2 November 2026)

`anatolearn/k8s/` contains Kustomize manifests (base plus a `production` overlay) for running several backend, web and ClamAV replicas behind an Ingress, with managed PostgreSQL and Redis, a migration Job and a backup CronJob. Rate limits are now shared between replicas through Redis (`RATE_LIMIT_STORE=memory` opts out), and `DB_POOL_MAX` sizes each replica's database pool. Render with `kubectl kustomize anatolearn/k8s/overlays/production`; the steps, scaling notes and limitations are in `docs/Deployment.md` and `docs/Architecture.md`. The manifests have not been applied to a live cluster. Docker Compose remains the local and single-server path.
