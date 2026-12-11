# Testing Log

## Docker PostgreSQL Init Script Mount
Date: 8 Jul 2026
Tester: Member B

### Test Method
Updated `docker-compose.yml` so the Postgres service mounts `backend/sql` to `/docker-entrypoint-initdb.d` as read-only. Validated the Docker Compose file with `docker compose config`.

### Expected Behavior
On first startup with an empty `postgres_data` volume, the official PostgreSQL image runs `001_schema.sql` and then `002_seed.sql`, creating and seeding the `anatolearn` database automatically.

### Results
Pass. `docker compose config` accepted the compose file and resolved the init mount to `/docker-entrypoint-initdb.d:ro`.

### Notes
The init scripts only run automatically when the PostgreSQL data volume is empty. Existing local volumes keep their current database contents and require a deliberate `docker compose down -v` reset before init scripts rerun.

---

## Task 7.7 — Video Playback Compatibility Test
Date: 15 Jun 2026
Tester: Member C

### Test Method
Tested using a standalone HTML file (outside the AnatoLearn codebase) with native HTML5 `<video>` elements — NOT tested within the actual AnatoLearn app, since the in-app VideoPlayer component (Task 7.4) and click-to-play wiring (Task 7.3) are not yet built. Test files were a YouTube video converted to `.mp4` and `.webm`.

### Test Environment
- Microsoft Edge Version: 149.0.4022.69 (Official Build) (64-bit)
- Google Chrome Version: 149.0.7827.103 (Official Build) (64-bit)
- Firefox Version: 151.0.4 (64-bit)
- OS: Windows

### Test Files
- test.mp4
- test.webm

### Results

| Format | Chrome | Firefox | Edge |
|---|---|---|---|
| .mp4 | Pass | Pass | Pass |
| .webm | Pass | Pass | Pass |

### Notes
Both .mp4 and .webm formats loaded and played correctly across all three browsers using native HTML5 `<video>` controls (play, pause, seek, volume). No buffering issues or playback errors observed.

### Conclusion
Chrome, Firefox, and Edge all support native HTML5 playback of `.mp4` and `.webm` formats, confirming the browser-level format support AnatoLearn can rely on.

**Update 15 Jul 2026: Task 7.4's real VideoPlayer.tsx now exists and was confirmed working in-app (see entry below) — this standalone test's original caveat about not verifying the actual app player no longer applies.**

---

## Task 8.3/8.5/8.6/8.7 — Quiz Creation, Attempt, and Scoring Flow
Date: 15 Jul 2026
Tester: Member C

### Test Method
Manual testing through the running app (`http://localhost:5173`) as both Teacher and Student roles, cross-checked against the database via `docker compose exec postgres psql`.

### Test Environment
- Local Docker Compose stack (frontend, backend, postgres)
- Chrome

### Results

| Flow | Result |
|---|---|
| Teacher creates a quiz (title/description/type/category) | Pass |
| Teacher adds multiple questions to a newly created quiz | Pass |
| Teacher edits a question before finishing quiz creation | Pass |
| Teacher deletes a question before finishing quiz creation | Pass |
| Cancelling quiz creation with zero questions added deletes the abandoned quiz | Pass — verified via `GET /api/quizzes`, quiz no longer listed |
| Finishing quiz creation publishes the quiz (`is_published: true`) | Pass |
| Student view only shows published quizzes | Pass — unpublished quizzes correctly hidden via `?published=true` |
| `GET /api/quizzes/:id/questions` no longer returns `correct_option` | Pass — verified in browser DevTools Network tab response |
| Student completes a quiz and submits | Pass |
| Score computed server-side via `POST /api/quizzes/:id/submit` | Pass |
| Attempt persisted to `quiz_attempts` table | Pass — verified via direct SQL query, 2 attempts recorded with correct `quiz_id`/`score`/`total_questions`/`correct_count` |
| Results screen shows correct score % and per-question feedback | Pass |
| Retry resets quiz state correctly | Pass |

### Notes
- Test data (13 throwaway quizzes created during development) was cleaned up via `DELETE /api/quizzes/:id` before final verification — only the 3 seeded quizzes plus genuinely created test quizzes remain.
- Known gap identified in this round, resolved in the next: Practical/Mixed quiz types rendered identical MCQ question forms — no open-ended question format existed in the schema at this point. See the following entry.
- Known gap: `quiz_attempts` has no `student_id`, so attempts are anonymous. Blocked on Task 9 (auth). Still unresolved as of the next entry below.

---

## Task 8.1/8.2/8.6/8.7 (extended) — Open-Ended Question Support
Date: 15 Jul 2026
Tester: Member C

### Test Method
Manual testing through the running app as both Teacher and Student roles, plus direct API calls via `Invoke-RestMethod` to verify response shape (specifically, that `model_answer`/`correct_option` are never sent to students).

### Test Environment
- Local Docker Compose stack (frontend, backend, postgres)
- Chrome

### Results

| Flow | Result |
|---|---|
| Schema migration (new enums, nullable MCQ columns, `quiz_attempt_answers` table) applied via full db rebuild | Pass |
| Teacher creates an open-ended question via `POST /api/quizzes/:id/questions` with `format: "open_ended"` | Pass |
| `GET /api/quizzes/:id/questions` excludes both `model_answer` and `correct_option` for open-ended and MCQ questions | Pass — verified via direct API call |
| Teacher can toggle between MCQ and Open Ended format when adding a question | Pass |
| Teacher can create a quiz mixing MCQ and open-ended questions | Pass |
| Quiz type badge auto-derives correctly (MCQ / Practical / Mixed) based on question formats present | Pass |
| Student sees a text box (not radio buttons) for open-ended questions | Pass — fixed a bug where open-ended questions initially rendered as blank MCQ radio buttons |
| Student submission with any open-ended answer returns `status: "pending_review"` and `score: null` | Pass |
| Results screen shows "Submitted — Pending Review" instead of a score when pending | Pass |

### Notes
- **Known gap, resolved in the next entry:** no teacher-facing UI existed yet to view pending attempts or grade open-ended answers. Backend endpoints were built but only reachable via direct API calls at this point.
- Test data from earlier sessions was not retained across this schema migration (full `docker compose down -v` rebuild) — only the 3 seeded quizzes remain as baseline content.

---

## Task 8.6 (bugfix) + Teacher Grading UI — Open-Ended Scoring & Review Flow
Date: 15 Jul 2026
Tester: Member C

### Test Method
Manual testing through the running app as both Teacher and Student roles across three separate graded scenarios to isolate a scoring bug, then a full end-to-end retest after the fix.

### Test Environment
- Local Docker Compose stack (frontend, backend, postgres)
- Chrome

### Bug Found and Fixed
Weighted score calculation in `PATCH /api/attempt-answers/:id/grade` divided MCQ-correct count by total question count instead of MCQ question count, understating the MCQ contribution to the blended score. Example: 1/1 MCQ correct + 3 open-ended scored 100 each returned 81% instead of the correct 100%. Fixed by dividing by `mcqCount`. Re-verified with three scenarios (all correct, MCQ correct/open-ended wrong, MCQ wrong/open-ended correct) — all now compute correctly.

### Results

| Flow | Result |
|---|---|
| Teacher opens "View Results" on a quiz with a pending attempt | Pass |
| Teacher can drill into a specific pending attempt and see student answers alongside model answers | Pass |
| Teacher assigns a 0-100 score to each open-ended answer | Pass |
| Attempt auto-transitions from pending_review to graded once all open-ended answers are scored | Pass |
| Weighted score calculation (post-fix) matches expected math across 3 test scenarios | Pass |
| Results screen shows per-question feedback for both MCQ (auto-graded) and open-ended (teacher-graded) questions | Pass |
| sessionStorage workaround: student sees "Awaiting teacher review" immediately after submitting, then sees the actual graded result (including per-question open-ended scores) when revisiting the same quiz in the same browser after teacher grading | Pass |

### Notes
- The sessionStorage-based result visibility is an explicitly documented stopgap, not real quiz history — see `api_endpoints.md` for the limitation note. Task 8.8 and real student attribution remain blocked on Task 9 (auth).
- Removed a results-screen summary sentence ("MCQ: X/Y correct · N open-ended reviewed") after review — deemed redundant given the per-question feedback cards below it already convey the same information more clearly.

---

## Codebase Audit — 3D Viewer, Video Player, and Team Alignment
Date: 15 Jul 2026
Tester: Member C

### Context
Before starting Task 7.1 (video upload), reviewed the group chat and a private chat with Member B to confirm current task ownership and avoid duplicating work. Two significant findings:

1. **The person referred to informally as "Tim" and Member B are the same person** — not two separate teammates. Member B's last detailed technical update was 8 Jul 2026; no reply since a 13 Jul check-in asking what they'd worked on.
2. **The actual codebase is substantially further along than `tasks.md` reflected**, because Member B's work was never fully documented back into the checklist. Pulled and reviewed `Viewer.tsx`, `Videos.tsx`, `VideoPlayer.tsx`, `ModelGallery.tsx`, and `App.tsx` directly rather than trusting stale checkboxes.

### Findings

| File | Status found | Notes |
|---|---|---|
| `Viewer.tsx` | Substantially built | Full annotation system (point/draw/region), teacher add/edit/delete modes, persistent CRUD to backend, camera framing, thumbnail auto-generation. Diverges significantly from the `labels`-based design originally in `Architecture.md`/`design.md` — see `database_schema.md` open question #3. |
| `ModelGallery.tsx` | Exists | Not reviewed in detail this round — referenced by `App.tsx` routing (`/3dviewer`) but file contents not pulled. |
| `Videos.tsx` | Real, working (pre-session) | Fetched from `GET /api/videos`, working search, links to detail page. Upload was an explicit stub ("Upload flow not wired yet") before this round's work. |
| `VideoPlayer.tsx` | Real, working (pre-session) | Full HTML5 `<video>` player with controls, autoplay, poster thumbnail, back navigation. Confirms Task 7.3 and 7.4 were already functionally complete before this round touched anything. |
| `App.tsx` | Confirmed routing | `/3dviewer` → `ModelGallery`, `/3dviewer/:modelId` → `Viewer`, `/videos` → `Videos`, `/videos/:videoId` → `VideoPlayer`. |

### Conclusion
`tasks.md` significantly understated progress on Weeks 2/3/5 (3D viewer) and Task 7.3/7.4 (video browsing/playback) — these are functionally complete, just implemented differently than the original task descriptions assumed, and the checklist was never updated to reflect Member B's work. `tasks.md` has been corrected accordingly in this update. Going forward, before assuming a task is unbuilt, pull and check the actual current file rather than trusting the checkbox.

---

## Task 7.1/6.2/6.4 — Video Upload, Publish Toggle, Edit, Delete
Date: 15 Jul 2026
Tester: Member C

### Test Method
Manual testing through the running app as Teacher and Student roles, plus direct `Invoke-RestMethod` calls (PowerShell 7, upgraded from 5.1 mid-session to support `-Form` multipart uploads) to verify the upload endpoint in isolation before building the frontend form.

### Test Environment
- Local Docker Compose stack (frontend, backend, postgres)
- Chrome (app testing), PowerShell 7.6.3 (API testing)

### Bug Found and Fixed
`express.static` was never configured — see `database_schema.md` "Static file serving" section for the full writeup. This was a pre-existing bug (predates this round), not something introduced by the upload work, but it was blocking video playback entirely and had to be fixed before upload testing could be considered meaningful.

### Results

| Flow | Result |
|---|---|
| Schema migration: `is_published` added to `videos` | Pass |
| `POST /api/videos/upload` — direct API test via `Invoke-RestMethod -Form` | Pass — created video with correct `video_path`, `is_published: false` |
| Uploaded file confirmed present on disk at `/public/videos/` | Pass |
| Static file serving fix confirmed via direct browser URL load | Pass |
| `DELETE /api/videos/:id` | Pass |
| `PATCH /api/videos/:id/publish` | Pass (via UI, see below) |
| `PUT /api/videos/:id` | Pass (via UI, see below) |
| `GET /api/videos?published=true` filters correctly | Pass |
| Teacher: real Upload Video form (title, description, file picker) replaces old stub | Pass |
| Newly uploaded video shows "Unpublished" badge | Pass |
| Teacher: Publish/Unpublish toggle on video card | Pass |
| Teacher: Edit modal (title, description) | Pass |
| Teacher: Delete with confirmation | Pass |
| Student: unpublished videos correctly hidden; published videos visible | Pass |

### Notes
- PowerShell 5.1 (default on Windows) does not support `Invoke-RestMethod -Form` for multipart uploads — required upgrading to PowerShell 7 via `winget install --id Microsoft.PowerShell` mid-session.
- `DELETE /api/videos/:id` removes the database row only, not the file from disk — flagged as a known gap in `api_endpoints.md`.
- Test video and its file were not manually cleaned from disk after testing (only the DB row was deleted) — low priority, but noted in case disk usage becomes relevant later.
---

## Task 9.1 — User Registration API
Date: 20 Jul 2026
Tester: 

### Test Method
Ran a real local Postgres instance (schema + seed + new `003_add_users.sql` migration applied), started `server.js` against it, and hit `POST /api/auth/register` directly with `curl` for 5 cases, then verified the database row directly with `psql`.

### Test Environment
- Local Postgres 16 + Node backend, outside Docker (sandboxed test environment, not the team's Docker Compose stack — recommend re-confirming once with `docker compose up --build` too)
- `curl` for API calls, `psql` for direct db verification

### Results

| Case | Expected | Result |
|---|---|---|
| Valid registration (teacher role) | 201, no `password_hash` in response | Pass |
| Duplicate email (case-different: `Jane@Example.com` vs `jane@example.com`) | 409 | Pass — confirms email normalization (lowercase/trim) works before the uniqueness check |
| Missing password | 400 | Pass |
| Invalid role (`"admin"`) | 400 | Pass |
| Password under 8 characters | 400 | Pass |
| DB row check | `password_hash` stored as a 60-char bcrypt hash, never returned by the API | Pass |

### Notes
- `bcryptjs` (pure JS) was used instead of native `bcrypt` to avoid native-module build issues inside the Docker container — same hash format, same security properties, just no compiled binary dependency.
- `003_add_users.sql` is additive-only (no `DROP TABLE`), unlike `001_schema.sql` — written this way so it's safe to run against the team's existing dev database without wiping other tables. See the file's header comment for the exact `docker compose exec` command to apply it manually.
- Login (Task 9.2), auth middleware (9.3), and the frontend `Login`/`Register`/`ProtectedRoute` pages (9.4-9.6) are still outstanding — registration alone does not protect anything yet.
- Not yet tested inside the actual Docker Compose stack — recommend a quick confirmation pass there before considering 9.1 fully closed, since the sandboxed test environment used here isn't identical (e.g. Postgres version/config could theoretically differ slightly from the `postgres:16` image).

---

## Task 9.2 — Login + JWT API
Date: 20 Jul 2026
Tester: 

### Test Method
Reused the same local Postgres + backend setup from the Task 9.1 test session (existing `jane@example.com` / teacher account from that session), hit `POST /api/auth/login` with `curl` for 5 cases, and manually verified the JWT payload and expiry.

### Test Environment
- Local Postgres 16 + Node backend, outside Docker (same sandboxed setup as the 9.1 test)
- `curl` for API calls

### Results

| Case | Expected | Result |
|---|---|---|
| Correct email + password | 200, `token` + `user` object, no `password_hash` | Pass |
| Wrong password | 401, generic `"Invalid email or password"` | Pass |
| Non-existent email | 401, **identical** message to wrong-password case | Pass — confirms the endpoint doesn't leak which emails are registered |
| Missing password field | 400 | Pass |
| Email case-insensitivity (`Jane@EXAMPLE.com`) | 200, same as canonical email | Pass |
| JWT expiry | `exp - iat` = 86400 seconds (24h) | Pass — decoded and checked manually |

### Notes
- Confirmed separately, in the actual Docker Compose environment, that Task 9.1 (registration) works end-to-end — see the Task 9.1 entry above. Task 9.2 was tested in the sandboxed environment only so far; recommend the same real-environment confirmation pass before considering it fully closed, same caveat as 9.1.
- The JWT is signed but nothing currently validates it on any other route — Task 9.3 (auth middleware) is what makes this actually protect anything. Right now, anyone with a valid *or* invalid token (or no token at all) can still hit every existing endpoint.
- Discovered and fixed a real deployment gotcha during the 9.1 rollout, worth keeping in mind for any future dependency changes: adding a package to `backend/package.json` is not enough on its own. Docker Compose's anonymous `node_modules` volume (`- /app/node_modules` in `docker-compose.yml`) persists across plain rebuilds, so `docker compose up --build` alone kept using stale `node_modules` without the new packages. Fix was `docker compose up --build --renew-anon-volumes backend`. Documented here so the next dependency change doesn't hit the same wall.

---

## Task 9.3 — Auth Middleware (authenticate + requireTeacher)
Date: 20 Jul 2026
Tester: 

### Test Method
Reused the same local Postgres + backend setup from the 9.1/9.2 test sessions. Registered a second test user (`sam@example.com`, student role) alongside the existing `jane@example.com` (teacher), logged in as both to get real JWTs, then ran a 9-case matrix with `curl` covering: no token, valid student token, valid teacher token, garbage token, and a malformed header, against both public and protected routes.

### Test Environment
- Local Postgres 16 + Node backend, outside Docker (same sandboxed setup as 9.1/9.2)
- `curl` for API calls, tokens extracted via `python3 -c "...json.load..."`

### Results

| Case | Expected | Result |
|---|---|---|
| `GET /api/models`, no token | 401 | Pass |
| `GET /api/models`, student token | 200 | Pass |
| `POST /api/quizzes`, student token | 403 (teacher-only) | Pass |
| `POST /api/quizzes`, teacher token | 201 | Pass |
| `DELETE /api/models/:id`, student token | 403 | Pass |
| `GET /api/models`, garbage/invalid token | 401 | Pass |
| `GET /api/health`, no token | 200 (public route unaffected) | Pass |
| `GET /api/programs`, no token | 200 (public — Register page needs this pre-login) | Pass |
| `GET /api/models`, malformed header (missing `Bearer ` prefix) | 401 | Pass |

### Bug Found and Fixed (self-caught during implementation, before any real testing)
The automated script used to add `authenticate`/`requireTeacher` to all 35 protected routes had a regex bug that dropped the trailing newline from each edited line, silently merging it with the next line's code (e.g. `app.get(...) => { const { published } = req.query;` all on one line instead of two). Caught immediately via `node --check` output looking suspicious combined with a manual `view` of the file, before any test traffic was sent. Fixed by restoring the pre-patch file from the previous session's delivered zip and re-running the corrected script. Full `diff` against the pre-patch version afterward confirmed only the intended 36 lines changed and nothing else moved.

### Notes
- **Important, not yet resolved:** `src/api/api.ts` sends no `Authorization` header on any request, and there's no logged-in state yet (`Login.tsx` is a stub). This means the currently-running frontend (Dashboard, Videos, Quizzes, Library, 3D Viewer — everything) will start receiving 401s on every page the moment this backend change is deployed. This is expected given the task sequence (9.4-9.6 are the frontend wiring), but it's a real, visible breakage, not just a documentation gap — see `api_endpoints.md`'s Auth section for the full note.
- Two routes were classified as `authenticate`-only rather than `requireTeacher` as judgment calls, not explicit spec: `PATCH /api/models/:id/thumbnail` (auto-triggered for any viewer, not just teachers) and `GET /api/attempts/:id` / `GET /api/attempts/:id/answers` (used by both the teacher grading UI and the student sessionStorage result-check workaround). See `api_endpoints.md` for the reasoning.
- Only tested in the sandboxed environment so far, not yet re-confirmed in the team's actual Docker stack — same caveat as 9.1/9.2, though 9.1 and 9.2 were both since confirmed there.

---

## Tasks 6.5, 6.6, 9.4, 9.6, 9.7 — Frontend Auth Wiring (Login, ProtectedRoute, Logout, Real Role Source)
Date: 20 Jul 2026
Tester: 

### Test Method
Static/build-level verification only this round — no running browser session against a live backend yet (that's the recommended next step, same pattern as the backend auth tasks before real-environment confirmation).

- `npx tsc --noEmit -p tsconfig.app.json` — full project type check
- `npx eslint` on all 5 changed files
- `npm run build` — real production Vite build
- Manual diff of `api.ts`'s method names before/after the rewrite (extracted every top-level method key from both versions and compared) to confirm no existing method was accidentally dropped or renamed while adding the shared `apiFetch` helper
- Inspected the actual built JS bundle to confirm `import.meta.env.DEV` compiles to a hardcoded `isDevMode:!1` (i.e. `false`) in production, not just "probably works"

### Results

| Check | Result |
|---|---|
| `tsc --noEmit` | Pass — 0 errors |
| `eslint` on the 5 changed files | Pass — 0 errors (1 pre-existing warning in `AppContext.tsx`, confirmed present in the file *before* any of this round's changes too, not introduced by this work) |
| `npm run build` | Pass — builds cleanly, no new warnings beyond a pre-existing bundle-size notice unrelated to these changes |
| All 35 original `api.ts` method names preserved after the `apiFetch` rewrite | Pass — confirmed via diff, only `login` and `register` added |
| Production build's `isDevMode` value | Confirmed `false` (`isDevMode:!1`) in the actual built bundle — the Student/Teacher nav toggle cannot function outside `npm run dev` |

### Bug Found and Fixed
None this round — the Task 9.3 route-merging bug (previous entry) was the one caught-and-fixed incident; this round's changes passed type-check, lint, and build cleanly on the first attempt.

### Notes
- **Not yet tested:** an actual login → dashboard → logout cycle in a real browser against the real running backend. Build-level checks confirm the code is well-formed and internally consistent, but not that the UX actually works end-to-end (e.g. whether the error message renders correctly, whether the program dropdown really syncs after login, etc.). Recommend testing this in the real Docker environment before considering these tasks fully closed, same pattern as every other task this round.
- `Register.tsx` is still a stub — the new Login page's "Register" link will currently land on a placeholder. Task 9.5 is the natural next piece of work.
- Task 6.5 was marked done retroactively in `tasks.md` — it's the same middleware already built and tested under Task 9.3 in the previous session, just re-labeled to match the actual task numbering in the spec (Task 9.3 explicitly depends on 6.5 and describes the same work). No new code, just a checklist correction.

---

## Real-Environment Confirmation — Tasks 6.5, 6.6, 9.4, 9.6, 9.7
Date: 20 Jul 2026
Tester: 

### Test Method
Manual testing in the actual Docker Compose environment (not the sandboxed setup used to build/verify these tasks), via the real browser UI at `http://localhost:5173`.

### Results

| Flow | Result |
|---|---|
| Login with valid credentials | Pass — redirects to `/dashboard` |
| Login with wrong password | Pass — shows error message |
| Login with wrong/unregistered email | Pass — shows error message |
| Logout | Pass — returns to `/login` |
| Visiting `/dashboard` directly while logged out | Pass — correctly redirected, dashboard does not render |

### Notes
This closes the loop on the "not yet tested against a real browser session" caveat noted in the previous entry for these same tasks — all previously-build-level-only verification is now also confirmed working end-to-end in the real environment.

---

## Task 9.5 — Registration Page (Frontend)
Date: 20 Jul 2026
Tester: 

### Test Method
Same verification pattern as the Task 9.4 frontend round: `tsc --noEmit`, `eslint`, and a full `npm run build`, plus (going one step further than 9.4's initial round) a direct API-level test confirming the exact payload shape the form sends round-trips correctly.

### Test Environment
- `tsc`/`eslint`/`vite build` — local, no server needed
- API round trip — local Postgres 16 + Node backend, outside Docker (same sandboxed setup as the backend auth tests)

### Results

| Check | Result |
|---|---|
| `tsc --noEmit` | Pass — 0 errors |
| `eslint src/pages/Register.tsx` | Pass — 0 errors |
| `npm run build` | Pass |
| `POST /api/auth/register` with the exact payload shape the form sends (`program_id` as a number, from converting the select's string value) | Pass — 201, account created |
| Immediately logging in with the newly registered account | Pass — 200, real token returned |

### Notes
- Not yet clicked through in an actual browser — recommend the same real-environment confirmation already did for Login/Logout/ProtectedRoute (see the "Real-Environment Confirmation" entry above) before fully closing this out: fill the form, submit, confirm redirect to `/login`, then log in with the new account.
- Client-side password length validation (≥8 chars) was added ahead of the API call, matching the backend's own rule — means the error shows instantly instead of waiting on a round trip for something the frontend can already catch.

---

## Real-Environment Confirmation — Task 9.5 (Register)
Date: 20 Jul 2026
Tester: 

### Test Method
Manual testing in the actual Docker Compose environment via the real browser UI at `http://localhost:5173/register`.

### Results

| Flow | Result |
|---|---|
| Register page renders correctly (name, email, password, role dropdown, program dropdown with 4 real choices, Create account button, Sign in link) | Pass |
| Submitting the form with a new test account | Pass |

### Notes
This closes out the last remaining "not yet clicked through in a real browser" caveat for Week 9 — every task in the auth chain (6.5, 6.6, 9.1-9.7) is now confirmed working end-to-end in the real environment, not just at the build/sandbox level.

---

## Tasks 4.1/4.3/4.4 and 10.1/10.2/10.3 — Search/Filter and Download/Export
Date: 20 Jul 2026
Tester: 

### Test Method
Real Postgres + backend, tested via `curl` with real teacher and student JWTs, plus static verification (`tsc`, `eslint`, `npm run build`) for the frontend pieces. Migration applied fresh to a real Postgres instance and confirmed clean (`ALTER TABLE` × 2, `CREATE TABLE` × 1, no errors).

### Test Environment
- Local Postgres 16 + Node backend, outside Docker (same sandboxed setup as all Week 9 backend tests)
- `curl` for API calls
- `tsc --noEmit`, `eslint`, `npm run build` for frontend verification

### Results — Search/Filter (4.1/4.3/4.4)

| Case | Expected | Result |
|---|---|---|
| Edit a model to set `body_system`/`body_part` | 200, fields persisted | Pass |
| `?system=Cardiovascular` | Only matching model(s) returned | Pass |
| `?q=A1` (keyword search) | Matches both `A1` and `A1 Copy` | Pass |
| `?q=<nonsense>` (no matches) | `[]` with 200, not 404 | Pass |
| No query params at all (regression) | All models, unchanged from before this round | Pass |
| `?published=true` alone (regression) | Same 3 published models as before | Pass |
| `?system=&part=&q=` combined | Correctly narrows to the single matching model | Pass |

### Results — Download/Export (10.1/10.2/10.3)

| Case | Expected | Result |
|---|---|---|
| Student downloads a published model | 200, correct filename (`A1.glb`) and `Content-Type` (`model/gltf-binary`), file content matches disk | Pass |
| Student attempts to download an unpublished model | 403 | Pass |
| Teacher downloads an unpublished model | 200 (teachers unrestricted) | Pass |
| Download logged to `downloads` table | Correct `model_id`/`downloaded_by` for both the student and teacher download | Pass |
| Export annotations as JSON (teacher) | Valid JSON, full annotation rows | Pass |
| Export annotations as CSV (teacher), including a description with an embedded quote and a comma | Properly escaped per CSV rules (RFC 4180-style doubled quotes, quoted field) | Pass |
| Student attempts annotation export | 403 (teacher-only) | Pass |
| `tsc --noEmit` | 0 errors | Pass |
| `eslint` on all changed files | 0 errors | Pass |
| `npm run build` | Clean | Pass |

### Bugs Found and Fixed
1. **CSV timestamp double-encoding.** First implementation ran every non-null value through `JSON.stringify()` if `typeof value === 'object'`, which also caught `Date` objects (`created_at`), producing an already-quoted JSON string that then got quote-escaped *again* by the CSV logic — resulting in triple-quoted timestamps (`"""2026-07-20T10:29:37.960Z"""`). Fixed by special-casing `Date` instances to use `.toISOString()` before the CSV-escaping step. Caught by manually inspecting the raw CSV output, not by an automated check — worth remembering that quiet formatting bugs like this don't surface in a 200-status/passes-schema-validation kind of test.
2. **Pre-existing lint error in `ModelGallery.tsx`**, unrelated to this round's new work but found while touching the file: `loadModels` was referenced inside a `useEffect` before its own `const` declaration further down the file. Not a runtime bug (the effect doesn't execute until after the whole component function body runs, so `loadModels` is already defined in the closure by the time it's called) but flagged by the project's ESLint config. Fixed by moving the function declaration above the effect that uses it.
3. **Design decision course-correction:** an initial version of the system/part filter interaction reset the part filter using a second `useEffect` that called `setState` inside its body — this trips the project's `react-hooks/set-state-in-effect` rule (a newer React Compiler–oriented lint rule, not present when most of the existing codebase was written, so this is the first time it's come up). Reworked to do the reset directly inside the system dropdown's `onChange` handler instead, which avoids the anti-pattern entirely rather than suppressing the lint rule.

### Notes
- All of this is confirmed working against a real backend in a sandboxed test environment, but **not yet confirmed in the actual Docker Compose environment or a real browser** — same "next step" pattern as every other task this round. The migration (`004_add_model_fields_and_downloads.sql`) needs to be applied there before any of this will work.
- Download UI shows a per-model disabled/loading state (`downloadingId`/`exportingId`) rather than a generic global spinner, so downloading one model doesn't visually disable buttons on unrelated model cards.

---

## Real-Browser Bug — Download Filename (CORS header exposure)
Date: 20 Jul 2026
Tester: 

### What happened
After confirming search/filter worked in a real browser, Tested the download button on a model card. The file downloaded successfully and contained genuinely correct model data (confirmed by inspecting it — real glTF JSON structure, `accessors`/`bufferView`/vertex data), but saved with the generic filename `download` instead of the expected `A1.glb`.

### Root Cause
`Content-Disposition` (which carries the real filename) is not in the browser's default cross-origin-readable response header allowlist. The frontend (`localhost:5173`) and backend (`localhost:5000`) are different origins, so this is a real cross-origin request subject to CORS rules. The header was genuinely present in every server response (confirmed via `curl -i` with an `Origin` header to simulate the browser's request — `Content-Disposition: attachment; filename="A1.glb"` was right there), but browser JavaScript (`fetch()` in `api.ts`) couldn't see it without the server explicitly exposing it via `Access-Control-Expose-Headers`.

This is why it passed every `curl`-based test earlier in the session (see the Task 10.1/10.2 entry above) — `curl` doesn't enforce CORS, so the exact same requests that "worked" from the command line were silently broken from a real browser the whole time.

### Fix
Added `exposedHeaders: ['Content-Disposition']` to the backend's global `cors()` middleware in `server.js`. Confirmed via `curl -i` with a simulated `Origin` header that `Access-Control-Expose-Headers: Content-Disposition` now appears in the response alongside the actual `Content-Disposition` header.

### Results

| Check | Result |
|---|---|
| Downloaded file contains real model data | Pass (confirmed even before the fix — the bug was cosmetic/filename-only, not data corruption) |
| `Access-Control-Expose-Headers: Content-Disposition` present in response | Pass (confirmed via `curl -i` with `Origin` header, post-fix) |
| Actual browser re-test after the fix | Not yet re-tested — recommend re-download a model to confirm the filename now shows correctly |

### Notes
This is a good example of a bug class that's invisible without an actual browser: everything about the request/response was correct at the HTTP level, and every automated check available in this round's sandboxed environment (no browser access) would have called this "done." It only surfaced because actually clicked the button. Worth keeping in mind for any future feature that relies on a custom response header being readable by frontend JS — it needs `exposedHeaders` even if `curl` says everything's fine.

---

## Task 8.8 — Real Student Attribution on Quiz Attempts
Date: 20 Jul 2026
Tester: 

### Test Method
Real Postgres + backend, tested via `curl` with real teacher and student JWTs (two separate student accounts, to confirm no cross-contamination), plus static verification (`tsc`, `eslint`, `npm run build`) for the frontend piece.

### Test Environment
- Local Postgres 16 + Node backend, outside Docker (same sandboxed setup as all other backend tests this round)
- `curl` for API calls
- `tsc --noEmit`, `eslint`, `npm run build` for frontend verification

### Results

| Case | Expected | Result |
|---|---|---|
| Migration applies cleanly | `ALTER TABLE` | Pass |
| Student submits a quiz | Attempt recorded with real `student_id` matching the logged-in user | Pass — confirmed via direct DB query |
| `GET /api/students/me/attempts` (that student) | Returns the attempt with the correct quiz title joined in | Pass |
| `GET /api/students/me/attempts` (a different student) | Empty array — no cross-contamination | Pass |
| `GET /api/students/me/attempts` with no token | 401 | Pass |
| Regression: `GET /api/attempts/:id` (old sessionStorage workaround) | Still works unchanged | Pass |
| Regression: `GET /api/quizzes/:id/attempts/pending` (teacher grading) | Still works unchanged | Pass |
| `tsc --noEmit` | 0 errors | Pass |
| `eslint` on changed files | 0 new errors (8 pre-existing `any`-type errors elsewhere in `Quizzes.tsx`, confirmed not introduced by this change — see notes) | Pass |
| `npm run build` | Clean | Pass |

### Notes
- The 8 pre-existing ESLint `no-explicit-any` errors in `Quizzes.tsx` (on `pendingAttempts`, `attemptAnswers`, `openEndedResults` state, from the earlier teacher-grading feature) were confirmed present before this round's changes too — not fixed, out of scope for Task 8.8, same judgment call as leaving `AppContext.tsx`'s pre-existing lint warning alone in an earlier session.
- Not yet confirmed in the real Docker environment or an actual browser — same "next step" pattern as everything else this round.
- The frontend adds a new "My Quiz History" section below the main quiz list (student view only), showing all attempts newest-first with quiz title, date, and either a score or a "Pending Review" badge — refreshes automatically right after a new submission, no page reload needed.

---

## Known Issues Found — 20 Jul 2026 (logged; both resolved later, see notes below)
Date: 20 Jul 2026
Tester: 

### Issue 1: Teachers can submit and grade their own quiz
`POST /api/quizzes/:id/submit` requires `authenticate` only — no check that the caller is a student. Found this by logging in as a teacher, using the dev-mode role toggle to display the Student view of a quiz she created, and successfully submitting an attempt. Confirmed at the code level: the route has no `requireStudent`-style guard (only `requireTeacher` exists as a role-check middleware; there's no equivalent for restricting *to* students). Per `PRD.md`'s role table (FR-15/section 6), only students should be able to take quizzes — teachers are explicitly excluded. This is a real RBAC gap, not just a dev-toggle quirk: even without the dev toggle, nothing stops a teacher's real JWT from calling this endpoint directly.

**Resolved (later work, 2026):** starting and submitting a quiz now require the student role, so a teacher's token is refused. Original note: **Not yet fixed.** Options to consider: add a `requireStudent` middleware (mirroring `requireTeacher`) and apply it to `POST /api/quizzes/:id/submit`, or decide this is acceptable (e.g. if teachers previewing/testing their own quiz is considered a feature, not a bug) — worth a deliberate decision either way rather than defaulting to "fix it," since PRD doesn't explain *why* teachers are excluded.

### Issue 2: Quizzes auto-publish immediately on creation
 noticed a newly created quiz already shows "Unpublish" (i.e. is published) right after finishing creation, with no separate manual publish step. **This is not a new bug** — it's documented, intentional behavior from 15 Jul 2026 (see Task 8.3's note in `tasks.md`): quizzes are created unpublished, but auto-publish once the teacher clicks "Done" after adding questions. Flagging here because Found it surprising when encountering it fresh — worth a deliberate decision on whether this is the desired UX (matches how a teacher might expect to "finish creating" to mean "ready for students") or whether quiz creation should leave quizzes unpublished by default, matching how model/video upload work (both start unpublished, requiring an explicit separate publish action).

**Resolved (later work, 2026):** new quizzes are now created unpublished and stay hidden from students until the teacher publishes them. Original note: **Not yet changed** — no action taken tonight, pending the decision on which behavior is actually wanted.

---

## Task 7.6 — Video-to-Annotation Linking UI (Teacher)
Date: 20 Jul 2026
Tester: 

### Context
This was previously blocked on an architecture decision (add a video link field, or drop it as out of scope), and had been treated as not the task since it touches `Viewer.tsx`. Decided to resolve the decision herself and build her half — the video-linking UI lives in `Videos.tsx`, not `Viewer.tsx`, so this was buildable without touching Tim's file. Task 7.5 (showing the linked video inside the 3D Viewer) remains open for Tim.

### Test Method
Real Postgres + backend, tested via `curl` with real teacher and student JWTs, plus static verification (`tsc`, `eslint`, `npm run build`) for the frontend.

### Test Environment
- Local Postgres 16 + Node backend, outside Docker (same sandboxed setup as every other backend test this round)
- `curl` for API calls
- `tsc --noEmit`, `eslint`, `npm run build` for frontend verification

### Results

| Case | Expected | Result |
|---|---|---|
| Migration applies cleanly | `ALTER TABLE` | Pass |
| `GET /api/annotations` (teacher) | Lists all annotations across all models, with model title joined | Pass |
| `GET /api/annotations` (student) | 403 (teacher-only) | Pass |
| Link a video to an annotation via `PUT /api/videos/:id` | 200, `annotation_id` set correctly | Pass |
| Re-fetch the video | `annotation_id` persisted | Pass |
| Un-link (omit `annotation_id` on a subsequent edit) | `annotation_id` correctly reset to `null` | Pass |
| Regression: old-style edit call with no `annotation_id` field at all | Still works, defaults to `null`, no error | Pass |
| Regression: `GET /api/videos` list still returns correctly | Pass | Pass |
| `tsc --noEmit` | 0 errors | Pass |
| `eslint` on changed files | 0 errors (after fixing one pre-existing issue — see notes) | Pass |
| `npm run build` | Clean | Pass |

### Notes
- Design decision made during this task: the FK lives on `videos.annotation_id` (pointing at the annotation), not on `annotations.video_id` (pointing at the video). This matches the original `tasks.md` spec's intent more closely (it proposed `videos.linked_label_id`) and keeps the entire feature buildable within `Videos.tsx` and the video routes in `server.js`, without touching anything in the annotations routes or `Viewer.tsx`.
- Found and fixed a pre-existing lint error in `Videos.tsx` while working in the file, unrelated to this task's new code: `loadVideos` was referenced inside a `useEffect` before its own declaration further down the file — same exact pattern as the one fixed in `ModelGallery.tsx` earlier this round. Fixed the same way, by moving the function declaration above the effect that uses it.
- Not yet tested in the real Docker environment or a real browser — same "next step" pattern as everything else built this round.
- The "linked annotation shown in the video management table/grid" part of Task 7.6's checklist was not built — the dropdown and save work, but there's no visual indicator on the video card/row showing which annotation (if any) it's linked to. Minor, could be added later.
## optimizingViewer further refactor — 21 Oct 2026
Implemented typed annotation/domain boundaries, shared serialization/draft updates, one exclusive tool mode, guarded model/video fetching, consolidated create/edit handling, duplicate-save protection, and model/thumbnail lifecycle cleanup. Scene-mutating annotation helpers returned to Viewer.tsx; UI panels no longer receive OrbitControls, and role controls read AppContext. Removed unused isolation state and dead camera clamp helper. Shared LinkedVideo definition replaced the duplicate panel definition.

Verification:
- npm run test:viewer: 10/10 pass. Covers API JSON round trips for point/legacy draw/legacy region/projected highlight/projected region, cached geometry/view/opacity retention, nullable legacy data, draft editing semantics, default colors, all tool transitions, and projection frame calculations without input mutation.
- npm run build: passes; existing bundle-size warning remains.
- Focused ESLint on touched TS/TSX/test files: zero errors; two inherited Viewer effect dependency warnings remain. Full unrelated application lint was not used as a completion gate.
- Browser teacher account: real GLB loads; exclusive highlight/region switching and cancel; select/edit saved annotation; create/save/delete a point; sequential numbering; linked video modal; neutral-view save; create/save projected highlight; draggable panel moves. Database re-fetch confirms edited text, deletion, generated projected geometry cache and opacity.
- Browser student account: same model/annotation/linked-video controls without teacher edit/draw actions. All four program selectors exercised. Invalid model identifier displays an error. Canvas count is one in Viewer and zero after navigation to gallery, including immediate exit from a second model load. No browser warnings/errors captured.
- Evidence: verification/viewer-refactor.png. Temporary QA accounts, records, and generated QA thumbnails removed; existing content retained.
Limits: no GPU-memory benchmark, comprehensive mobile/tablet or cross-browser sweep, injected network-failure/double-click test, or full region-fill gesture test. Lifecycle safety is supported by guards/disposal review and canvas/navigation checks, not a measured zero-leak guarantee.

## Shorter Viewer.tsx — 21 Oct 2026
Reduced the prior working Viewer from 1,413 to 1,167 lines. Extracted useAnnotationEditor (form/persistence workflow), ViewerOverlay (presentational composition/list/video UI state), and createAnnotationBadge (canvas painting only). Reused hit-target cleanup for annotation deletion; removed the unused model-radius ref. Scene mutations, textures/materials/geometry, and raycasting remain in Viewer.
- npm run test:viewer: all 10 pass; npm run build: passes, existing bundle warning remains.
- Focused lint: zero errors; two existing effect-dependency warning sites remain. The scene effect's warning now includes editor; adding the changing controller object as a dependency would recreate the scene on form input, so no suppression or broad dependency change was made.
- Browser teacher test: actual GLB load; collapse/expand list; edit and save seeded annotation; edit again then cancel; draw/save a new projected highlight; reopen seeded annotation's linked video; close dialogs. Database check confirms edited label preserved, canceled text absent, second annotation inserted with projected cached geometry. Student account has view-only controls. Returning to gallery leaves zero canvas elements. No captured browser warnings/errors. Screenshot: verification/viewer-shorter.png.
- Isolated QA users/content and generated thumbnail removed afterward. Existing content retained. No API, schema or uploaded-file format change.
Limits: full region-fill gesture, injected API-failure/double-submission, repeat mobile/tablet/cross-browser sweeps and GPU memory profiling were not repeated for this extraction. Existing baseline tests and the prior Viewer regression log remain applicable.

## Viewer further reduction to 972 lines — 21 Oct 2026
Before this step: 1,167 lines; after: 972 lines. Extracted loadViewerAnnotations with injected typed repository and plain-record rendering callbacks. Reused data/editor hooks for neutral-view and delete persistence. Centralized selected/hovered identity matching and camera application. Replaced three tool-state mirror refs/effects with one mode ref.
- Expanded focused Node suite: 16/16 pass, including existing serialization/projection/mode tests plus loading/cache/selection cases. Specifically tests no rendering after a late response or navigation during cache persistence, continuing after a cache-save error, cache reuse, and reporting load failures without changing the view.
- Build passes (existing bundle-size warning); focused lint has zero errors/two previously tracked effect-dependency warnings. Whitespace diff check passes.
- Browser: teacher model and annotation loading; select/delete loaded point; create replacement point with single mode ref; save neutral view; reload preserves point and neutral view. Actual student sees loaded point without teacher edit actions. Returning to gallery leaves zero canvas elements; no captured browser errors/warnings. Database re-fetch verifies original point deleted, one replacement and neutral view persisted.
- QA users/model/annotations/generated thumbnail removed; existing user content retained. Evidence: verification/viewer-under-1000.png.
Scope limits: projected-region gestures, all-program/mobile/cross-browser sweeps and GPU profiling were not repeated; prior regression records remain separate evidence. No API/database contract changes, and no measured rendering-performance claim.

## Viewer reduced from 972 to 859 lines — 21 Oct 2026
Extracted plain drawing sample storage/preview state and DOM event subscriptions. Centralized projected draft defaults, painted-hit acceptance, non-projected visual setup and shared-geometry-aware mesh cleanup. Added cleanup cancellation/guard for the existing deferred region-generation timer. Scene resources remain local to Viewer.
- Build passes; all 21 focused tests pass. New tests cover pointer offsets/zero-sized canvas, jitter rejection, aligned sample arrays, copying inputs/snapshots, reset between drawings, every event listener removed including both pointermove handlers and resize, idempotent unsubscribe, and projected fill/stroke defaults.
- Focused ESLint: zero errors/two inherited Viewer effect-dependency warning sites. Scene warning now lists drawing and callback dependencies; no warning suppression or changing controller-object dependency was added. Diff whitespace check passes.
- Actual teacher browser: GLB load; seeded legacy draw/filled-region selection; drag and save projected highlight through extracted sampler; generated geometry cache and 0.32 opacity verified in database; delete highlight; reload preserves both legacy annotations and allows selection. Student account sees legacy annotations without edit/draw controls. Returning to gallery leaves zero canvas elements. No captured browser errors/warnings. Evidence: verification/viewer-859.png.
- QA users/model/annotations/generated thumbnail removed afterward; existing content preserved.
Limits: no full region-fill gesture, GPU profiling, new cross-browser/mobile/program sweep, or direct masked hover/click coordinate automation in this pass. Sampling/event tests and actual highlight drawing support this refactor; no measured speedup or exhaustive leak guarantee is claimed. API/schema/storage formats unchanged.

### Viewer basic-renderer consolidation � 21 Oct 2026
Reduced Viewer.tsx from 859 to 810 lines. Production TypeScript/Vite build passes; 22 viewer tests pass. Added coverage preserving point position/size, legacy drawing samples, triangle coordinates, colors, transparency and missing-data handling. Focused ESLint: zero errors, two inherited effect-dependency warnings. Existing large-bundle warning remains. Docker images rebuilt and login page renders in the browser. Browser scope for this pass is startup only; teacher/student annotation interaction, responsive layouts and four-program checks were not rerun. Previous interaction verification remains recorded above. No API, schema or storage changes.

### Final Viewer consolidation - 21 Oct 2026
Reduced Viewer.tsx from 810 to 760 physical lines by consolidating scene registration, hotspot/hit-target construction, point conversion and camera synchronization. Production build and all 22 Viewer tests pass. Focused ESLint reports zero errors and the same two effect-dependency warnings; the existing large-bundle warning remains. Docker images rebuilt and all three services started. Browser verification used a temporary teacher and point annotation to confirm model loading, numbered annotation rendering, list selection, camera focus and details rendering with no console warnings/errors. Both temporary records were deleted afterward. Responsive and four-program checks were not repeated. No API, schema or storage changes.

## Architecture and design documentation audit - 21 October 2026

Rewrote repository-root Architecture.md against the current frontend, viewer modules, API client, Express server, SQL scripts, manifests and Docker configuration. Replaced the earlier design specification with the implemented light/dark palette, typography, page layouts, role controls, viewer panels, dialogs and breakpoint behavior. Added current-reference guidance to README.md. No application, API, schema or asset behavior changed.

Verification for this pass:
- Cross-checked route paths/provider order, session/theme persistence, role/program behavior, API authorization, storage formats/limits, annotation mappings/cache/disposal and quiz grading against source.
- Cross-checked UI classes, page grids, theme variants and modal/panel structure against source; documented limitations rather than claiming browser-verified responsive/accessibility coverage.
- Attempted npm run build: could not run TypeScript because tsc is not installed in this checkout.
- Attempted npm run test:viewer: stopped at module loading because package three is not installed. The 22 source-defined cases were not executed successfully in this pass; prior passing records above are historical.
- No browser, API, database or GPU checks performed for this documentation-only change.
- tasks.md was already deleted in the incoming working tree; preserved that deletion instead of restoring or replacing the user's task file.

## Main-agent instruction and requirement reorganisation - 21 October 2026

Replaced the multi-role Agents.md with a main-agent role, reference map, workflow, documentation responsibilities and task-status rules. Moved product/role, prototype-content, visual and QA acceptance obligations into PRD.md section 13. Preserved the former Agents.md engineering sections (architecture layers, implementation rules, development order, naming, expected types and viewer checklist) in coding_guidelines.md section 17, with additional boundary guidance and no relaxation of existing requirements. Updated README.md with document ownership.

Verification: compared the original Agents.md sections against their new destinations, checked local Markdown links in the revised agent instructions, and ran git diff --check. No runtime code changed; build, browser, API and regression tests were not rerun for this documentation reorganisation. Existing implementation/requirement differences remain. The incoming tasks.md deletion was preserved.

## Access, programme, assessment and usability implementation — 22 October 2026

Implemented the seven requested work areas: authenticated teaching files; publication/programme/attempt ownership and thumbnail permissions; teacher-controlled downloads; programme assignment/filtering; transactional assessment submission/grading and complete teacher results; label movement/question bank/timers/photo materials; model-format and keyboard/mobile/error-feedback improvements. Updated root Architecture.md/design.md plus README/API/schema/storage/model-format documentation. Migration 008 was applied additively to the local PostgreSQL database; existing models begin with downloads disabled and existing quizzes remain untimed. Incoming task-file deletion and unrelated documentation work were retained.

### Automated verification

- Production TypeScript/Vite build passes in the existing Node 22 frontend container. The existing large-bundle warning remains (about 1.12 MB minified after adding USDLoader).
- ESLint: zero errors, two existing Viewer effect-dependency warning sites. Provider/context/hook definitions were separated instead of suppressing refresh rules; development hot-reload context identity errors observed while editing were resolved. Final clean-load browser checks captured no warnings/errors.
- `npm run test:viewer`: 22/22 pass.
- `npm run test:models`: 2/2 pass, real OBJ triangle and embedded USDA-in-USDZ archive parsing.
- Backend `node --test tests/access.test.js tests/integration.test.js`: 17/17 pass (four policy/validation cases plus the integration parent and twelve workflow subtests). Tests exercise all four programme IDs at policy level, cookie/bearer asset access and byte ranges, publication enforcement, forbidden thumbnail writes, explicit download flags, programme reassignment, timer sessions/hidden keys, duplicate/malformed submissions, owned results, grading/final scores, expiry, question-bank copies/category/edit/delete, active-session question locks/cancellation, favourite-deletion triggers and photo delivery/logout.
- Injected an answer-insert foreign-key failure: response 500, attempt/answer writes rolled back and session remained unconsumed. The expected database-error log is part of that test. A guarded question edit returns the expected 409, also logged by error middleware.
- Actual frontend proxy checks from its localhost origin: unauthenticated video/model URLs returned 401; authenticated cookie requests returned 200. `/public/videos/s.mp4`, `/@fs/app/public/videos/s.mp4`, backend source and compose-file aliases returned 403. Earlier requests using the Docker service hostname were rejected by Vite's Host allowlist and were not counted as authorization evidence.
- Local host npm install failed; verification used the already-installed container dependencies rather than claiming a successful host installation.

### Browser verification

Used isolated temporary teacher/student accounts, a triangle OBJ, point annotation/linked existing sample video and a timed MCQ quiz. Verified mobile navigation expansion, authenticated OBJ rendering, annotation selection and Move placement, linked native video controls, programme selection filtering, teacher download permission persistence/enabled action, student timer/countdown, 100% score, persisted history and owned answer review after a clean reload. Verified Escape closes a result dialog and restores the invoking control's focus. Teacher View Results displayed the graded student's score; Edit Questions saved the temporary question to the bank with its category; saved timer/programme settings were visible. Narrow-viewer overlap found during QA was corrected by moving instructions down and reserving toolbar/list space.

Evidence: [access-assessment.png](verification/access-assessment.png). Model position update and assessment results persisted through API/database-backed workflows. Logged out of both test accounts and removed recorded QA users/model/video/quiz/annotations/bank copies/generated OBJ/thumbnail afterward; pre-existing content retained. Integration tests independently remove their temporary records/files.

### Scope limits

Browser checks used the in-app Chromium browser at its narrow viewport. A full desktop/tablet/four-programme browser sweep, Chrome/Edge/Firefox/Safari matrix, GPU leak profiling, concurrent teaching-session load tests and complex/binary USDZ exporter coverage were not performed. USDLoader's USDA parser requires compatible formatting in the tested fixture; UASSET still requires export to GLB and multi-file glTF needs embedding/conversion. Basic upload signatures are not antivirus scanning. Download flags govern the attachment feature and cannot stop an authorised viewer extracting model bytes delivered for rendering. Cloud storage adapters, embedded model annotation exports, backup automation, old orphan-file cleanup and complete accessibility certification remain separate PRD/operational work. No claim of full PRD compliance is made.


## 22 October 2026 — follow-up regression, session lifecycle and recovery

Confirmed product choices: teachers may self-register; students see published assigned-programme and shared content. Applied additive migration 009 to the local PostgreSQL volume. No volume reset or live-data restore was performed.

| Check actually run | Result |
|---|---|
| Frontend TypeScript + Vite production build | Passed; initial JS 366.38 kB / gzip 97.32 kB, lazy Viewer 749.95 kB / gzip 195.44 kB. Viewer chunk still exceeds warning threshold. |
| Frontend ESLint | 0 errors; 2 existing Viewer effect-dependency warnings. |
| Viewer regression suite | 22 passed. |
| OBJ/USDZ parser suite | 2 passed; no claim of broad binary-USDC support. |
| Backend policy suite | 4 passed. |
| Backend real-DB integration | 14 scenarios passed (15 TAP tests including parent). Covers four actual student and teacher programme accounts, assigned/shared list/direct reads, revoked bearer/cookie denial, independent teacher session, abandoned untimed expiry, active-session preservation and question-edit lock during transport grace, alongside prior transactional/access checks. |
| Responsive Chromium smoke | 30 page/role/width combinations: Dashboard, Models, Videos, Quizzes, Library; student + teacher; 375/768/1440px iframe viewport. No horizontal document overflow after fix; no rendered img missing alt. These are layout smoke checks, not complete workflow/accessibility certification. |
| Tablet navigation | Found 992px document width in a 768px quiz viewport. After moving desktop navigation to xl, document fits (753px with scrollbar). Mobile menu opens and navigates. Search controls and logo now have accessible names. |
| Student timed quiz browser workflow | Disposable PT student started 60s quiz, selected answer, submitted, received 100% and a history entry. Saved verification/responsive-quiz.png. |
| Backup + isolated restore | ops/Backup.ps1 -VerifyRestore succeeded: snapshot-20261022-022729; pg_restore into restore_snapshot_20261022_022729; every asset hash and selected table row count matched. Backend restarted. Restored data remains isolated for inspection. |
| Backup exposure protection | Frontend-origin requests to /backups/.../database.dump and /@fs/app/backups/.../database.dump both returned 403. Backups are ignored by Git and Docker context. |

The first expanded programme-matrix test run exposed duplicate synthetic email generation in the test helper; unique fixture suffixes fixed it and the full integration suite passed on rerun. Expected injected SQL-FK failures and protected-edit 409 messages still appear in test output and are asserted regression cases. Temporary browser users, models, videos, quiz/attempts and generated files were removed using the fixture cleanup script before the backup.

Only in-app Chromium was connected. Chrome/Edge/Firefox/Safari, real mobile hardware, every programme through every browser workflow, textured-model annotation stress, GPU/concurrent load and complete assistive-technology checks remain unverified. The harness browser log captured one MutationObserver parameter error without an app source location during frame navigation; no source usage was found, so its origin is unresolved and this run does not claim a clean console certification. Backup scheduling/off-site replication, orphan cleanup, embedded annotation exports and a complete cloud storage adapter remain separate work.


## 22 October 2026 — viewer reliability pass

Implemented model-ID/file-path scene lifetime, current callbacks via Effect Events, stale-mutation guards/editor reset, numbered-hotspot picking, pointer capture/cancellation, orbit-drag click suppression, nearly collinear region rejection, responsive camera framing/clipping, damping-safe explicit poses, resource/context disposal, loading feedback and inline annotation errors. API routes, database schema and supported file formats did not change.

| Verification actually run | Result |
|---|---|
| Frontend ESLint | Passed: 0 errors, 0 warnings. Both former Viewer dependency warnings resolved without suppressions. |
| Viewer unit/regression suite | 26 passed, including portrait/extreme-aspect framing, scale-dependent clipping, immutable move payloads preserving IDs while invalidating cache, thin/collinear region rejection, cancellation/unsubscription and click-vs-drag behavior. |
| Format parser suite | 2 passed (OBJ and USDA in USDZ). |
| TypeScript + Vite build | Passed; initial JS 366.43 kB, lazy Viewer 754.14 kB. Viewer chunk warning remains. |
| Existing anatomy GLB | A1's 3.74 MB textured model loaded in connected Chromium. Rotate/zoom/reset verified visually. Found and fixed damping causing motion after reset; reset now restores the initial view immediately. No original model/annotation edits were made. |
| Teacher textured glTF | Two transformed meshes with embedded checker texture rendered. Clicking a numbered canvas hotspot opened its annotation. Linked video reached readyState 4, advanced playback and had no media error; Escape closed the dialog and restored focus. |
| Annotation creation/move | Drew and saved a projected highlight. Empty label produced an inline error. Moved point and highlight to the second mesh, retained point ID 15 and video link, and reloaded. Stored polygon rendered; edited opacity to 100%, moved region to mesh 1 and reloaded. Teacher-generated projected caches persisted with 99/72 position values. |
| Region invalid input | Near-straight drag produced 'Draw a region with an enclosed area' instead of a save form. Full polygon authoring was not automated. |
| Metadata update | Saving the fixture's neutral view preserved the active scene/annotation selection and showed a toast. |
| Repeated SPA navigation | Five gallery -> textured viewer -> gallery cycles: canvas count 1 inside, 0 outside. No new warning/error during these cycles after correcting fixture PNG. |
| Student workflow | Authoring controls absent; all three saved labels rendered; linked video played (readyState 4, no error) and Escape restored focus. |
| Responsive viewer | 375/768/1440px iframe widths had matching document width and canvas CSS widths; draw buffers tracked device pixel ratio (468/960/1800px). No document overflow. |
| Final fresh-load console | No new errors/warnings during final student load/playback/resizing checks. |

During development, the initial one-pixel fixture PNG failed decoding; it was replaced with a valid generated checker texture. Adding a hook to useViewerContent during live HMR caused a hook-order error; a full reload resolved the development refresh state, and the final fresh-load checks were clean. Colour-input automation changed the native control value without updating React's draft, so this pass does not claim a successful browser colour-change verification. Opacity persistence was verified.

Saved proof: verification/viewer-textured-region.png. Fixture setup refuses to overwrite an existing manifest and cleanup removed the temporary users, two models, annotations, linked video, generated model files and thumbnails. Existing teaching records were preserved.

Limits: only connected in-app Chromium; no Firefox/Safari/standalone Edge/Chrome certification, real-touch hardware, complete freehand polygon authoring, delayed-network CRUD stress, skinned/animated browser fixture or GPU-memory/concurrency benchmark. Resource disposal paths were reviewed, not measured with a GPU profiler. Cross-mesh drawing still uses a dominant source mesh, and the existing projected-surface fallback behavior remains unchanged. Broader accessibility, content organisation, portable exports and production deployment work remain separate follow-ups.


## 22 October 2026 — accessibility and error/retry pass

Started/confirmed the development stack with Docker Compose. Implemented page-local resource lifecycle and persistent status/retry UI, accessible field associations, background-inert/scroll-locked dialogs, navigation focus semantics, reduced motion and unified JSON/download error handling. Backend routes, schema and storage are unchanged.

| Verification actually run | Result |
|---|---|
| Frontend production build | Passed: initial JS 373.98 kB, lazy viewer 754.14 kB; viewer chunk warning remains. |
| ESLint | Passed with 0 errors/warnings. |
| Client API regression | Passed: connection failure, malformed successful JSON, non-JSON gateway error, safe 5xx fallback, preserved 4xx validation, auth-401 isolation and protected JSON/download expiry. |
| Viewer / format suites | 26 viewer + 2 OBJ/USDZ parser cases passed. |
| Backend policy/integration | 4 policy tests + 14 real-DB scenarios passed (15 TAP tests including parent). Expected injected SQL/409 output is asserted by the existing suite. |
| Teacher form names | Upload Model, Upload Video, Upload Content, Create Quiz and Edit Questions were inspected in the connected Chromium browser. Visible dialog inputs/selects/textareas had associated labels or explicit accessible names. Model system/part filters were also named. |
| Dialog keyboard/isolation | Upload Model initially focused its close control; Shift+Tab wrapped to Upload, Tab wrapped back, Escape closed it and restored the upload trigger. Body overflow was hidden while open, 7 background branches inert, then overflow restored and inert count returned to 0. Nested stack cleanup is implemented but was not browser stress-tested. |
| Skip navigation | Tab + Enter on Skip to content focused main-content. Subsequent SPA navigation focused the main region. |
| Controlled outage | Stopped backend only. Videos showed separate persistent video/annotation-link failures; Dashboard showed an error and unavailable stats; Library showed a resource error with Try again. These views did not claim empty content. Restarted backend, clicked Library Try again and restored the resource list without reloading the page. |
| Unavailable video | A valid numeric route for an absent video showed a heading, back navigation and retry. Repeated failed retry retained keyboard focus on Try again. The nonnumeric /videos/... path remains handled as a file route by the development proxy. |
| Student keyboard quiz | Selected Femur using Space, used Tab/Tab/Enter to submit and received 100%. The named radio group/answers, history entry, modal cleanup and focus return were observed; no authoring controls appeared. |
| Mobile navigation | Native browser viewport override 375x812: menu opened, Escape from a link closed it and restored Toggle navigation focus; document width remained 375px. Override was reset afterward. |

Proof: verification/content-retry.png captures the deliberate materials outage and retry control. Backend was restarted and services were left running. Browser fixture accounts, model/video/quiz, generated attempt and file were cleaned using the existing disposable fixture script after verification.

Deliberate outages/missing-content probes produced expected HTTP errors in browser logs; healthy navigation afterward produced no new error/warning in the inspected interval. This was in-app Chromium only. No complete NVDA/VoiceOver, contrast, captions/transcripts, reduced-motion visual audit, real touch hardware, four-programme browser matrix or WCAG certification is claimed. Resource stale-response guards were reviewed; slow-network race injection and nested-dialog stress remain unverified. Content taxonomy, portable exports, deployment/off-site backup scheduling and broad release performance testing remain separate work.


## Screen-reader/compatibility follow-up — 22 October 2026

Reason the previous items remained open: prior runs used the connected in-app Chromium browser, with no screen reader or independent browser-engine execution. This follow-up checked available surfaces rather than treating missing coverage as a passing result. Installed Chrome/Edge executable paths exist; neither appears in the connected browser inventory. Firefox/NVDA were absent at the standard paths checked. Only IAB and MCP Apps are exposed; native app automation is disabled. No screen-reader or four-browser pass is claimed.

Implemented page-specific titles and a stable polite/atomic route status; named main landmarks on auth pages; associated registration password instructions; expanded/pressed annotation states and a named selected-details region.

Executed checks:
- Docker frontend lint: passed, no warnings/errors.
- Docker frontend production build: passed; initial JS 374.65 kB, viewer 754.23 kB; existing chunk-size warning remains.
- Chromium login/register navigation: page titles and named main landmarks visible in accessibility tree; route status changes with destination.
- Disposable authenticated student dashboard and model viewer: corresponding title/status exposed.
- Model fixture 40: Space selects QA point, pressed state changes false to true; named “Annotation details: QA point” region exposes description and linked video. Enter collapses the annotation list, aria-expanded becomes false and annotation button disappears. Evidence: verification/annotation-accessibility.png.
- Manual spoken-output testing, Firefox, Safari and standalone Chrome/Edge execution: not run; environment prerequisites and release procedure in accessibility_compatibility.md.

Fixture setup used backend/tests/browser-fixture.js with temporary accounts/model/quiz/video; cleanup recorded below. No content policy, schema or backend route changed.

Cleanup completed successfully: temporary users 68/69, model 40, quiz 26, video 10 and generated fixture files removed. Docker services remain running.


## Playwright/axe alternative completed — 22 October 2026

The user explicitly selected terminal Playwright testing because no screen reader was available. Added @playwright/test 1.64.1 and @axe-core/playwright 4.14.0, four browser projects, owned disposable fixtures, HTML/JSON reports and a sanitized summary generator. Chrome/Edge used installed channels; Firefox/WebKit were downloaded into the ignored project directory.

Final consolidated execution started at 08:20:51 UTC / 16:20:51 Singapore and completed in 200 seconds: **35 passed, 1 skipped, 0 failed**. Chrome 155.0.8059.85, Edge 155.0.4283.62 and Firefox 157.0 each passed all nine workflows. Windows WebKit 27.2 passed eight workflows; its separate MP4 playback check was explicitly skipped. All 116 axe scans returned zero violations for the configured WCAG 2 A/AA and 2.1 A/AA rules. See verification/browser-accessibility-summary.json for check names, limitations and incomplete/manual-review rule IDs.

Verified real UI/authentication for both roles, light/dark five-section navigation, titles/current-page/main focus, upload dialog Tab/Shift+Tab/Escape/inert background, compact navigation/skip link, rendered OBJ/keyboard annotation details, linked-video modal, native MP4 playback on three browsers, keyboard MCQ submission with 100% result, and intercepted 503 read failure/retry recovery. Media HTTP range delivery returned 206. The final suite uses 1440×900 desktop and 375×812 compact navigation; it is not a complete programme-by-browser-by-viewport matrix.

Findings fixed:
- Low-contrast slate-400/dark-slate-500 secondary text and linked-video close text; updated to contrasting theme colours.
- WebKit skipped the href-only skip link during Tab navigation. Explicit tabindex=0 makes it reachable; the final WebKit keyboard check passed.
- The test now waits for the rendered dashboard, uses Enter to invoke a dialog/submit quiz, and checks inert DOM state directly. WebKit pointer-click focus behavior is not treated as proof of keyboard return focus.
- Browser downloads/report directories were being polled by the Docker/Windows Vite watcher, causing severe QA-induced delays. Explicit ignored paths restored normal test runtimes; local reports/manifests/binaries are also excluded from lint/Docker/Git and denied by Vite file serving. One earlier Chrome viewer readiness timeout disappeared in subsequent runs. Viewer readiness has a bounded 45-second assertion, not a performance certification.

Known platform/manual limits:
- Windows Playwright WebKit returned NotSupportedError for the existing H.264 Main, yuv420p/AAC LC MP4 despite working authenticated delivery. The app showed its media error; actual Safari/macOS playback remains required. No Safari success is inferred.
- Axe incomplete findings include complex-background contrast, annotation icon label matching, video captions and WebKit autoplay audio. The minus-icon name matches collapse intent; full manual contrast/caption/audio review and NVDA/VoiceOver speech were not performed.
- Build and lint passed after the fixes (lint 0 errors/warnings). Initial JS 374.66 kB, viewer 754.28 kB; existing viewer chunk-size warning remains. Scoped diff whitespace check passed.
- npm audit reported 16 existing dependency advisories (4 moderate, 12 high); the new Playwright/axe packages were not listed. The production-only audit reported 2 of these in react-router/react-router-dom (1 high, 1 moderate). A general dependency upgrade was outside this compatibility change; these remain a separate remediation item.

All final disposable users/models/quizzes/videos/attempts and generated assets were cleaned by global teardown; the local fixture manifest is absent. All three Docker services remain running. No production schema, product policy or backend API route changed. Screenshot proof: verification/playwright-dashboard-dark.png.


## Follow-up: autoplay and repeat verification — 22 October 2026

Standalone `/videos/:videoId` no longer starts playback on page load; the learner starts playback with the native controls. The linked-video dialog keeps autoplay after the explicit Watch action. Added a Playwright assertion that standalone playback has no `autoplay` attribute.

Checks run in this workspace:
- `npm run lint`: pass, no errors or warnings.
- `npm run build`: pass; existing Vite viewer-chunk size warning (754.28 kB) remains.
- `npm run test:viewer`: 26/26 pass.
- `npm run test:api`: 1/1 pass.
- `npm run test:models`: 2/2 pass.
- `git diff --check`: no whitespace errors; one pre-existing extra blank line warning in root `coding_guidelines.md`.

Re-running `npm run test:browser` was blocked before fixture creation: the host sandbox denied localhost socket access to ports 5173/5000. Docker services had reported healthy, but subsequent Docker API access was denied through the Docker Desktop named pipe, so no host-side rerun or container-side retry was possible. The previously recorded 35 passed / 1 skipped browser matrix is historical and predates the autoplay assertion; it is not represented as a fresh run here. `npm audit` likewise could not reach `registry.npmjs.org` (`ENOTFOUND`), so dependencies were not changed without current advisory data. Earlier audit findings (16 total, 2 production React Router advisories) remain unresolved until the registry is reachable.

Actual Safari/macOS video, NVDA/VoiceOver spoken output, exhaustive rendered-state contrast checks, and caption accuracy review remain open. The user selected Playwright/axe as the available screen-reader alternative; it does not establish spoken output.


## Captions, dependency remediation and browser rerun — 22 October 2026

This supersedes the earlier blocked rerun and dependency counts above. Optional English WebVTT caption delivery was implemented: teachers can provide/replace/remove a VTT file with a video, the backend validates its header and size and stores it under an opaque protected path, and playback exposes a native English caption track. Existing authentication, publication and programme access rules protect the track. Database migration `010_video_captions.sql` was applied to the running local database without resetting its volume. Caption text is teacher-supplied; the application does not generate or certify it.

Dependency remediation completed with registry access. Frontend and backend `npm audit` each report **0 vulnerabilities**. The frontend moved to Tailwind CSS 4 with its Vite plugin; backend development now uses Node's watch mode instead of Nodemon, removing the vulnerable transitive dependency chain.

Final `npm run test:browser -- --retries=1`: **39 passed, 1 skipped, 0 failed** across Chrome, Edge, Firefox and Playwright WebKit. Chrome, Edge and Firefox each passed 10/10 tests; WebKit passed 9 and skipped the unsupported Windows H.264/AAC playback case. All 116 axe scans reported zero detected violations for configured WCAG 2 A/AA and 2.1 A/AA rules. WebKit exercised protected VTT retrieval through the authenticated browser request context because it did not automatically request the track for the fixture media. This verifies the track response and markup there, not native caption rendering in Safari. See `verification/browser-accessibility-summary.json`.

Other checks after the final code changes: frontend lint passed; production build passed with the existing large Viewer chunk warning; viewer tests 26/26, API tests 1/1, model tests 2/2, backend unit tests 5/5, and backend integration tests 16/16. `git diff --check` reports only the pre-existing extra blank line at EOF in root `coding_guidelines.md`; the added PRD trailing spaces were removed. Representative light/dark palette contrasts are documented in `accessibility_compatibility.md`; this is not a complete manual audit. Actual Safari/macOS video and caption rendering, screen-reader spoken output, and teacher-supplied caption accuracy remain unverified.

## Layered backend refactor — 22 October 2026

Refactored the Express backend into 13 feature modules with routes, controller bindings, application services and SQL repositories. server.js now handles process startup; app.js composes middleware/routes. Shared HTTP adaptation, role/content gates and upload configuration are separate. Authentication, all 64 endpoint methods/paths, response formats, file delivery and database schema are preserved. Existing assessment/question-bank imports remain compatibility shims. No migration or new runtime dependency is required.

Checks actually run in this pass:

- Final backend `npm test`: **8/8 passed**, including policy, HTTP adapter and layer-boundary checks.
- Final backend `npm run test:integration`: **19/19 passed** (18 scenarios plus the parent test). Covers existing programme/publication/session/grading/rollback/bank/caption policies plus registration, origin rejection, model upload/update/neutral view/download, parameterized model filtering, annotations and JSON/CSV exports, video/resource/quiz management and favourites. Deliberately induced database and question-lock failures log expected errors while their rollback/denial assertions pass.
- Frontend production build and lint passed. The existing Viewer chunk-size warning remains; no frontend source changed.
- All **66 backend source files** passed `node --check`. An AST comparison against the original route declarations confirmed **64/64 endpoint methods and paths** preserved.
- Full Playwright run: **39 passed, 1 skipped, 0 failed** across Chrome, Edge, Firefox and WebKit. Windows WebKit's unsupported H.264/AAC playback remains the expected skip. This ran after module extraction/shared validation cleanup and before the final repository filter/projection cleanup.
- After the final repository cleanup, a focused Chrome run passed **3/3**: student sections in both themes, teacher sections in both themes and keyboard quiz submission/results. The final backend checks above also ran after that cleanup. The full four-engine suite was not repeated after those last changes.
- Browser and integration fixtures were cleaned. Generated dashboard screenshots were restored so this backend refactor does not replace the existing visual reference. Final `git diff --check` passed.

The browser commands first ran the configured full suite because npm argument forwarding did not retain the requested filter in this PowerShell environment. The focused rerun invoked the Playwright CLI directly: `node node_modules/@playwright/test/cli.js test --project=chrome --grep 'main sections|quiz keyboard'`. Raw reports are ignored local artifacts; the existing shareable browser summary belongs to the previous documented run and was not regenerated for this refactor.

Limits: services use plain HTTP-shaped result records rather than a fully transport-independent domain model, and still coordinate local filesystem effects. No cloud-storage adapter was added. Actual Safari/macOS media/caption rendering and spoken screen-reader output were not verified. Product requirements and prior acceptance gaps remain unchanged.

## Docker backend recovery and host dependency fix — 23 October 2026

The backend container crash-looped with `Cannot find module 'helmet'`. Its anonymous `/app/node_modules` volume predated the dependency, and the `./backend` bind mount does not replace it. `docker compose up -d --build --renew-anon-volumes` recreated the anonymous volume while keeping `postgres_data`; the backend then applied migrations and listened on port 5000. The host `backend/node_modules` also lacked `helmet`, so `npm ci` was run in `backend/` from the lockfile (135 packages, 0 vulnerabilities).

Checks actually run in this pass: `docker compose ps` shows the postgres, backend and frontend containers running; `http://localhost:5000/api/health` returned 200 and `http://localhost:5173/` returned 200; backend `npm test` 8/8 passed; `require('./src/app.js')` loads on the host; frontend `npm run lint` and `npm run build` passed. Docker setup notes in `README.md` were updated with the renew-volume command and the host `npm ci` step.

Limits: the compose stack still uses development credentials and secrets. Browser flows and authenticated API behaviour were not re-tested in this pass.

## Administrator role for user management — 23 October 2026

Users page, `/api/users` routes and `/api/audit-log` are now administrator-only; teachers get 403 and are redirected away from `/admin/users`. Added migration `015_admin_role.sql` (applied automatically on backend restart), `scripts/create-admin.js`, admin-aware layout/breadcrumbs/profile, and admin guards (cannot demote/disable/delete self, last active administrator protected).

Checks actually run in this pass: backend `npm test` 8/8; backend `npm run test:integration` 31/31, including new assertions that teachers cannot list, create or unlock accounts or read the audit log, and that administrators can; frontend `tsc -b` and `npm run lint` clean. In the browser a temporary teacher had no Users link, no "Manage users" quick action and was redirected from `/admin/users`; a temporary administrator landed on Users, saw only the Users nav, and was redirected from `/3dviewer`. Both temporary accounts were deleted afterwards. The integration suites previously failed with 429 from the login limiter (10 per 15 minutes); they now set `DISABLE_RATE_LIMIT=true` in-process.

Limits: production build and the Playwright suite were not re-run.

Video resume: migration 016 applied on backend restart; frontend `tsc -b` and eslint clean; backend `npm test` 8/8. In the browser a temporary student paused video 1 at 43 s (stored `position_seconds` 43), reloaded and playback resumed at 43 s; leaving via Back to Videos while playing saved the new position. The first run exposed a missing `findPosition`/`savePosition` export in `videos.repository.js` (500 on `GET /api/videos/:id`), now fixed. The temporary account was deleted. Not run: integration suites, Playwright suite, end-of-video reset, 10 s periodic save, `pagehide` save.

Favourites/downloads dropdown: migration 017 applied; frontend `tsc -b` and eslint clean. In the browser a temporary student favourited a model (card heart, dashboard lists it) and a library item (heart on and off, `/api/favorites` reflected both), and the dashboard no longer shows "Available for you". A temporary teacher saw one Downloads select per model and no Enable/Disable buttons; changing it updated `is_downloadable` (restored afterwards). Temporary accounts deleted. Integration suites: see below if recorded; otherwise not run.

Dashboard unfavourite: `tsc -b` and eslint clean. In the browser a temporary student with a favourite model, video and library item clicked the first heart; that card disappeared without navigating and `/api/favorites` no longer listed it. Temporary account deleted. Not run: automated suites, undoing an unfavourite from the dashboard.

## Stored-file cleanup, password-check lockout and quiz delete protection — 25 October 2026

Changes: deleting a model, video or resource now removes its stored files (unless another row uses them); `npm run cleanup:orphans` lists/removes files nothing refers to; wrong passwords on change-password, delete-account and the two-factor password checks count toward the account lockout and return 429 while locked; deleting a quiz with attempts or an active session returns 409.

Checks actually run in this pass (local Postgres 16, local file storage, `DISABLE_RATE_LIMIT=true`): backend `npm run lint` clean (`--max-warnings 0`); `npm test` 40/40; `npm run test:integration` 83/83, including two new files. `fileCleanup.integration.test.js` uploads a model and a video through the API and confirms both files exist and are gone after delete; confirms a file shared by two rows survives the first delete and is removed with the second; confirms paths outside the upload folders, `..` paths, URLs and null are never removed; confirms deleting a link resource touches no file; and confirms the orphan finder skips referenced and recent files and `deleteOrphans` removes only the old orphan. `passwordLockout.integration.test.js` confirms four wrong current passwords are counted, the fifth locks the account, the right password and delete-account are then refused with 429 and the account survives; a correct password clears earlier failures; wrong passwords on delete-account and MFA setup are each counted; a quiz without attempts deletes (200) while one with an attempt or an active session returns 409 and keeps the attempt.

Not run: the S3 branch of file removal and of `listAssets` (only the local driver was exercised), resource file (non-link) upload-then-delete through the API, glTF-companion handling in the orphan finder, the frontend and Playwright suites, and a production-compose deployment. The first test run failed only because the test used an administrator account on teacher-only routes; the test was corrected, no product code changed for that. The frontend was not changed and does not yet show a special message for the 409 and 429 responses beyond the server's text.

## S3 storage test, lockout message and dev compose pass-through — 25 October 2026

`tests/s3Storage.test.js` (part of `npm test`) runs the S3 branches of `storage.js` against an in-memory bucket substituted for the SDK client: prefixed keys on write, stat of present and missing objects, listing across three pages, removal (including of a missing object) and refusal of `..` paths. It does not talk to real S3, so IAM permissions, `ListBucket` rights, real pagination limits and S3 consistency are still unverified. The password-check lockout response now says how many minutes remain, and the integration test checks the wording. The development `docker-compose.yml` now passes the MFA, quota, idle-timeout and lockout variables through. Quiz delete returning 409 is not reachable from the current UI (it only deletes quizzes abandoned during creation), and server messages already reach the user, so no frontend change was made. Checks run: backend lint clean, `npm test` 42/42, `npm run test:integration` 83/83; compose file parses as YAML, but `docker compose config` and a container start were not run.

## Image dimension checks, passkeys and committed browser tests — 25 October 2026

Changes: photos and generated thumbnails are refused above `IMAGE_MAX_DIMENSION` / `IMAGE_MAX_MEGAPIXELS` (sizes read from PNG, JPEG and WebP headers); passkeys (WebAuthn) as a second factor (migration 022, `@simplewebauthn/server` and `/browser`, profile card, login step); a self-contained Chromium suite in `anatolearn/tests/e2e` run by `npm run test:e2e` and a new CI job.

Checks actually run (local Postgres 16, local file storage): backend lint clean; `npm test` 46/46 (new `imageSize.test.js` covers header parsing for PNG, JPEG, WebP lossy/lossless/extended, over-limit and unreadable images, environment overrides, and upload validation); `npm run test:integration` 92/92, including `passkeys.integration.test.js`, which drives the real endpoints with a software authenticator (ES256, "none" attestation, CBOR encoded in the test helper): registration needs the password and counts wrong ones; wrong-origin and reused challenges are refused; a good assertion starts a session and updates the counter; replay, tampered signature, wrong origin, non-advancing counter and a junk token are refused (failures counted toward the lockout); an authenticator code cannot sign in a passkey-only account; the last factor cannot be removed while `MFA_REQUIRED=true`; an administrator's 2FA reset removes passkeys. Frontend `tsc -b`, lint, build and the `test:api`, `test:viewer`, `test:models` suites passed. `npm run test:e2e` passed 7/7 in Chromium: authenticator-app enrolment with recovery-code sign-in (plus an axe check of the profile page), adding a passkey in the real browser WebAuthn API through Chromium's virtual authenticator, signing in with it, removing it, a device without the credential failing to sign in, idle-session expiry, sign-out-everywhere, lockout from the change-password form (with the minutes-remaining message), a teacher seeing others' content read-only and claiming unowned content, and an administrator transferring content.

One existing assertion in `features.test.js` was fixed: it looked for the lockout event inside the newest 1000 audit rows and failed once the log was large, so it now filters by action.

Not run or not covered: the browser tests use Chromium only (no Firefox, WebKit or Edge) and a virtual authenticator, so real hardware keys, platform authenticators (Touch ID, Windows Hello, phone passkeys), Safari and cross-device passkey flows were not tried; passkeys over https on a real domain (the relying-party ID and origin settings) were exercised only for `localhost`; the new CI job itself has not run on GitHub yet; the existing Docker-based four-browser suite in `tests/browser` was not re-run; image-size limits were not tried with real large photographs through the UI, and a file whose header understates its pixel size is not detected.

## Redis read caching — 2 November 2026

Implemented programmes/name lookup, raw content metadata/lists, model annotations, dashboard counts and per-user/per-teacher aggregate caching. Redis is a separate private service in both Compose stacks. Applied additive migration 023 to the existing local PostgreSQL database without a reset; existing content was retained. Tests insert/delete isolated records. No frontend source changed.

Checks actually run:

- Host backend `npm test`: 51/51 passed, including five new cache unit tests (coalesced reads and object isolation; argument scoping; generation changes and late stale fills; disabled/disconnected/version failure/corrupt-entry fallback; bounded Redis command waits and write failure; propagated database errors and oversized payload bypass). Host and container backend lint passed.
- `docker compose exec -T backend npm run test:cache`: passed against real Redis 7.4/PostgreSQL 16. Confirms Redis hit counters increase on repeated metadata reads; programme visibility; per-student live resume positions over shared cached video metadata; cached statistics; content/user/annotation invalidation; deletion; rollback; deferred invalidation before commit; two independent transactions completing writes concurrently before their commits; disconnected-client fallback.
- Existing `npm run test:integration`: 92/92 passed twice after correcting invalidation locking. These suites import the application without starting `server.js`, so Redis is not connected in those processes; real-cache coverage is in `test:cache` and the running API check, not inferred from those regression results.
- Concurrent regressions initially exposed cache-version lock deadlocks. Replaced immediate statement invalidation with deferred constraint triggers, a commit-time ordering lock and once-per-transaction/domain updates. Added an explicit two-transaction regression and reran all 92 checks successfully twice. A temporary attempt to connect Redis through global test hooks was removed after connection-timeout/lifecycle problems; no hooks or changes to existing test files remain.
- Running API: repeated `/api/programs` requests returned four programmes and increased Redis hit counts; after the final backend restart two requests produced two additional cache hits. Stopping Redis still returned HTTP 200/four programmes; Redis was restarted afterwards. Backend and Redis were left running and Redis reports healthy.
- Frontend `npm run build` passed in Docker after `npm ci` refreshed its stale node_modules volume (the initial build could not find the already-declared `@simplewebauthn/browser` dependency). No manifest/source change was needed for that refresh.
- Development `docker compose config --quiet` and production `docker compose -f docker-compose.prod.yml config --no-interpolate --quiet` passed; production validation was structural and did not deploy the AWS stack or validate real secrets. `git diff --check` passed.

Environment limitation: backend `npm test` inside the development container passes 50/51; the existing security-log test expects `/ops/cloudwatch/setup-alarms.sh`, which is not mounted in that container. The same complete suite passes 51/51 on the host. No browser/Playwright, cross-browser, real AWS/S3, load/latency, cache-memory-pressure or multi-replica stampede benchmark was run. Generated geometry still runs/renders in the browser; caching does not establish a WebGL speed improvement. The migration uses broad domain invalidation, and cache hits still query PostgreSQL versions and execute live access/session guards.

Commit-hook repair (2 November 2026): diagnosed CRLF in `.githooks/commit-msg` with `git ls-files --eol`, converted the working hook to LF, and added `.gitattributes` rules for hooks/shell scripts. Git Bash syntax verification and the actual commit validate the hook.

## Redis GitHub Actions integration — 2 November 2026

Added a Redis 7.4 service with port 6379 and a ping health check to the backend CI job. Added a dedicated `npm run test:cache` step after migrations and existing suites, with step-scoped REDIS_URL/CACHE_ENABLED and a two-minute timeout. Existing triggers and other jobs are unchanged.

Checks actually run: parsed the complete workflow with PyYAML and checked the Redis image/port/health check, cache-step environment, migration-before-test order, timeout and existing triggers. `git diff --check` passed. Ran `docker compose exec -T -e CACHE_ENABLED=true -e REDIS_URL=redis://redis:6379 backend npm run test:cache`: 1/1 passed against local Redis/PostgreSQL, covering real hits, invalidation, rollback, deferred concurrent commits, programme visibility, statistics, video progress isolation and disconnected-client fallback. Local testing uses the Compose hostname rather than the GitHub runner's localhost mapping. No GitHub-hosted run was triggered or observed; workflow execution on GitHub remains unverified until this change is pushed and a PR/main trigger fires. No application runtime code changed, so frontend/browser and unrelated regression suites were not rerun in this pass.

## Kubernetes manifests and shared rate limiting — 2 November 2026

Checks actually run: `npm test` in `anatolearn/backend` (54 tests, including the new `tests/rateLimitStore.test.js`, which uses a fake Redis client to check that two stores share one counter, that the window TTL is set only on the first hit, decrement/reset behaviour, per-process fallback when Redis is not ready or errors, and when the shared store is enabled) passed; `npm run lint` passed with zero warnings. `kubectl kustomize anatolearn/k8s/overlays/production` rendered 23 objects with hashed ConfigMap names correctly referenced.

Not run: the manifests were not applied to any cluster and were not schema-validated (kubeconform could not be downloaded in this environment). The Redis rate-limit store was not exercised against a real Redis, the PostgreSQL integration suites and `test:cache` were not rerun, and the nginx configuration was not started. `BACKUP_ONCE` mode was not run. No load test was performed.

## Kubernetes follow-up: shared nginx config, CI workflows, load test script — 2 November 2026

Changed `ops/nginx.conf` to include `/etc/nginx/upstream.conf` so Compose and Kubernetes share one server configuration; removed the copied `k8s/base/nginx.conf`. Added `.github/workflows/kubernetes.yml` (manifest render and kubeconform validation, `nginx -t`), `.github/workflows/images.yml` (image builds, GHCR publish on main) and `ops/loadtest/k6.js`.

Checks actually run: `kubectl kustomize` still renders the production overlay with the new `upstream.conf` ConfigMap key mounted at `/etc/nginx/upstream.conf`; both new workflows parse as YAML; the k6 script passes `node --check` as an ES module.

Not run: nginx, Docker and k6 are not available in this environment, so the nginx configuration was not syntax-checked, the images were not built, and the load test script never ran against a server. The kubeconform and `nginx -t` jobs will first run on GitHub. The login request shape and endpoint paths in the k6 script were checked against the backend source, not by execution.

## CI repair after merging development into the Kubernetes branch — 7 November 2026

The pull request targets `development`, which already contained the quiz-interface work (full-page quizzes, 3D annotation questions, draft autosave) that had never run through CI. Merging it exposed failures unrelated to the Kubernetes changes, fixed here:

- Backend `layers.test.js`: `assessments.service.js` and `questions.service.js` ran SQL directly. The four statements (annotation reference lookup, matching label lookup, model existence, reference annotation list) moved into the matching repositories (`findAnnotationReference`, `listModelAnnotationLabels`, `findModel`, `listReferenceAnnotations`) with identical SQL. `quizzes/editor.service.js` also runs SQL in a service but is not covered by that test; it was left alone.
- Backend `ownership.integration.test.js`: `POST /api/quizzes/editor/commit` is a teacher write route without an ownership guard. Without an id it inserts a new quiz owned by the requester, exactly like `POST /api/quizzes`, so it was added to the test's "creating something new" exceptions. The id-bearing route `PUT /api/quizzes/:id/editor/commit` keeps its ownership guard.
- Frontend TypeScript (which also broke the production web image build and the Trivy scan): `ThreeDQuestion.tsx` reduce now typed as `THREE.Vector3`; unused `ArrowLeft` import removed; optional payload fields in `Quizzes.tsx` coalesced to `null`.
- Frontend lint: `let` to `const` for `loadError`; the draft timestamp is read through a module-level `currentTime()` instead of `Date.now()` inside the component body. Eight `react-hooks/set-state-in-effect` errors are suppressed with line-level `eslint-disable-next-line` comments, each with a reason. These effects deliberately mirror router location or a changed question into state; removing the rule violation properly means restructuring those components and was not attempted. Three `exhaustive-deps` warnings remain (they do not fail `npm run lint`).

Checks actually run locally against PostgreSQL 16 and Redis: backend `npm test` (54 passed), `npm run lint` (zero warnings), `npm run test:integration` (92 passed), `npm run test:cache` (1 passed); frontend `tsc -b`, `npm run lint` (0 errors), `test:api`, `test:viewer`, `test:models`, `npm run build`, and `npm run test:e2e` (7 passed, Chromium). Not run locally: the Trivy scan, CodeQL, gitleaks, and the Docker image builds (no Docker daemon); the web image's only failing step was the TypeScript build, which now passes.

## Trivy findings in the backend image's npm — 7 November 2026

The Trivy job on pull request 63 failed on ten HIGH findings, all in npm's own bundled packages inside the `node:22-alpine` base image (brace-expansion, ip-address, pacote, picomatch, sigstore), not in the application's dependencies. `backend/Dockerfile.prod` now runs `npm install -g npm@12.2.2` before installing the app. I inspected the published npm 12.2.2 package and its bundled versions meet or exceed every fixed version Trivy listed (brace-expansion 5.0.12, ip-address 10.7.5, pacote 22.0.1, picomatch 4.0.5, sigstore 5.0.0). npm is kept rather than deleted because `docs/Deployment.md` runs `npm run cleanup:orphans` and `npm run backfill:sizes` inside the production container. Not verified: there is no Docker daemon here, so the image was not rebuilt and Trivy was not rerun locally; the CI Trivy job on the pushed commit is the check. npm 12.2.2 requires Node 22.22.2 or newer, which the current `node:22-alpine` provides.

## Trivy findings in the web image's base — 7 November 2026

After the npm fix the Trivy job failed on the web image: dozens of HIGH and CRITICAL fixed vulnerabilities in Alpine OS packages (openssl, musl, expat, libpng, libxml2, zlib, curl, pcre2, tiff and others) shipped in `nginxinc/nginx-unprivileged:1.27-alpine`. Docker Hub lists no recent rebuilds of the 1.27 line; the maintained tags are the 1.30 stable and 1.31 mainline lines (last pushed 19 October 2026). `Dockerfile.web.prod` and the nginx syntax check in `.github/workflows/kubernetes.yml` now use `1.30-alpine`, the stable line, which keeps the same nginx configuration directives. Not verified: no Docker daemon here, so the image was not rebuilt or rescanned, and it is not known whether 1.30-alpine is free of every fixable HIGH/CRITICAL finding; the CI Trivy job on the pushed commit decides. If findings remain, the next step is an `apk upgrade` layer in the final stage.

The 1.30-alpine base cut the web image's Trivy findings from dozens to ten (brotli, curl, expat, musl, zlib), each already fixed in the Alpine 3.24 repositories after the base image was built. `Dockerfile.web.prod` now runs `apk upgrade --no-cache` as root in the final stage and returns to uid 101. Not verified locally (no Docker daemon); the CI Trivy job decides.

## Quiz editor lint suppressions reduced from seven to four — 7 November 2026

Earlier in the CI repair I silenced seven `react-hooks/set-state-in-effect` errors (not eight; an eighth error was fixed by moving `Date.now()` out of the component body) with line-level comments. Three of them were avoidable and are now fixed without any suppression:

- `ThreeDQuestion.tsx`: the camera mode now returns to orbit when the viewer becomes locked, and the loaded model, annotations, loaded flag and error reset when the question's model id changes, both by adjusting state during render (storing the previously seen value) instead of an effect that set it after paint. The behaviour is the same: the reset still runs once per change, before the new model is fetched.
- `ThreeDQuestionEditor.tsx`: the annotation list is stored together with the model id it was fetched for and derived, so clearing or changing the model never shows another model's annotations (previously the old list stayed on screen until the new response arrived).

Checked by running the same scratch browser test against the old and the new code: mocked models and annotations, a generated one-triangle binary glTF, and the real teacher quiz editor. Both versions listed the right annotations after each model change, emptied the list when the model was cleared, mounted the WebGL scene under "Create new annotations", reloaded it when the model changed (a request for the new model, canvas present) and raised no page errors. The scratch test is not in the repository. Also run: `tsc -b`, `npm run lint` (0 errors, the same three warnings), the API, viewer and model tests, the production build, and the full browser suite.

The remaining four suppressions are in `Quizzes.tsx` and were left on purpose. They mirror the router location into component state (open the editor on `/quizzes/create`, reset it when navigating back to `/quizzes`, resume or review an attempt named by the URL, clear the in-memory attempt on browser Back). Removing them properly means moving the editor and the attempt-taking flow into their own route-owned components, which touches quiz draft autosave and has no automated coverage; each comment states why the effect exists.

## Kubernetes section of the deployment guide rewritten — 7 November 2026

`docs/Deployment.md` now has a full Kubernetes guide (steps K1-K10: cluster, add-ons, S3 role, managed PostgreSQL and Redis, images, overlay and secret, database role, deploy, first administrator, verification), plus updating, scaling and load testing, troubleshooting, tear-down and known limitations. It also corrects the first-administrator command (the earlier summary omitted the name and email arguments and `kubectl exec` has no `-e` flag, so the password goes through `env`) and records that the web image now sets its own upstream file, uses nginx 1.30 and applies Alpine updates. Documentation only: the commands were not run against a real cluster or AWS account. Checked: code fences are balanced, and file paths, secret keys, autoscaler limits and cross-references to steps 2, 3, 11, 12 and 13 were compared with the manifests and the existing guide.

## Flaky MFA enrolment browser test — 7 November 2026

`tests/e2e/mfa.spec.mjs` read the recovery-code list with `allInnerTexts()` straight after clicking "Turn on". That call does not wait, so on a slow runner the list had not rendered and the test failed with "Expected length: 10, Received length: 0" (seen once on a Dependabot pull request, passing on re-run). It now waits for ten list items with `toHaveCount(10)` before reading them.

Reproduced first: a scratch copy of the test with the `/api/profile/mfa/enable` response delayed 1.5 seconds failed with exactly that error, and the waiting version passed under the same delay. After the change the full browser suite passes (7 of 7) and the MFA test passed five repeated runs, locally against PostgreSQL 16 with Chromium. The scratch tests were deleted. No application code changed.

## Frontend lint errors cleared — 6 December 2026

`npm run lint` failed with one error and three warnings, and CI runs it. The error was in `StudyModeControls.tsx`: the label side-hysteresis called `setState` inside an effect (`react-hooks/set-state-in-effect`). The remembered sides are now adjusted while rendering, guarded so state only changes when a label actually crosses the central band; the logic is unchanged and the unused `useEffect` import was removed. The three `react-hooks/exhaustive-deps` warnings (`ThreeDQuestion.tsx` twice, `Quizzes.tsx` once) are intentional dependency choices (marker geometry is tracked by a signature string; the quiz route hydrates once through `routeHydration`), so each now carries a targeted `eslint-disable-next-line` with a comment saying why, matching the existing convention. Adding the dependencies would reload the 3D scene or re-run route hydration.

Run: `npx eslint .` (0 problems), `tsc -b`, `npm run build`, `npm run test:viewer` (26 of 26) and `npm run test:models` (2 of 2) before the change; `build` and `test:viewer` again after it. Backend `npm run lint` and `npm test` (54 of 54) passed on the baseline. Not run: backend integration tests, the Playwright browser and e2e suites, and no browser check of the study-mode label behaviour, so the render-time side adjustment is verified by lint and type checks only.

## Spec Kit constitution and baseline specification — 6 December 2026

Documentation and configuration only; no application code changed. Created `.specify/memory/constitution.md` and `specs/001-anatolearn-platform/spec.md` (with `checklists/requirements.md`), and replaced `Agents.md` with the Spec-template `AGENTS.md`. Checked by script: the spec contains all 93 requirement rows found in `docs/PRD.md` (`FR-*`, `NFR-*`) with identical IDs and text, plus four new IDs. Manual review against the spec-quality checklist: two items remain open (two `[NEEDS CLARIFICATION]` markers; success criteria not yet assessed against the code). Lint, build and tests were not rerun; the Spec Kit skills (`/speckit-clarify`, `/speckit-plan`, `/speckit-analyze`) were not run.

## Spec Kit plan and task generation — 6 December 2026

Documentation only; no application code changed and no application checks were rerun. The route inventory in `specs/001-anatolearn-platform/contracts/api-routes.md` was generated by script from the route files (103 routes, 8 without `authenticate`: register, login, MFA verify, passkey options and verify, logout, health, programmes). Coverage check by script: of the 97 spec requirement IDs, 21 were not named in tasks, plan or research on the first pass; tasks T039-T042 were added for backup/restore, question bank and materials, usability and contrast, and model import. A few of the remaining IDs are covered only through user stories or success criteria in the spec. Not run: `/speckit-clarify`, `/speckit-analyze`, `/speckit-converge` (task T038), and none of the performance, integration, browser or e2e checks.

## Integration, e2e and first performance baselines — 6 December 2026

Environment: Linux container, 4 CPUs, PostgreSQL 16 and Redis installed locally, Node 22, Chromium from `/opt/pw-browsers` (`E2E_CHROMIUM_PATH`; the project's Playwright expects a newer browser build than the one installed).

- `npm run migrate` applied 26 migrations to an empty database.
- Backend `npm run test:integration`: 92 of 92 pass. `npm run test:cache` (Redis): 1 of 1 pass.
- `npm run test:e2e`: 7 of 7 pass (MFA, ownership, passkeys, sessions) after pointing it at the installed Chromium; the first attempt failed only because the expected browser binary was missing.
- `npm run test:browser`: **not run**. Its setup shells out to `docker compose exec` and needs the Docker development app on port 5173, which this container does not have. Still open (task T004).
- New `npm run test:perf` (model load time): synthetic 50 MB GLB, software-rendered Chromium, local backend. Unthrottled: first visit 1,404 ms, repeat visit 1,349 ms (nothing cached; download 270 ms and 196 ms). 400 Mbit/s: 2,881 ms. 100 Mbit/s: 6,359 ms. Spec target SC-006 is 1,000 ms on a first visit: **not met on this rig, even unthrottled**. Limits: no GPU, synthetic mesh, reference network undefined.
- New `npm run test:load` (student journey): 1,000 students over 30 s, half loading the 50 MB model or 20 MB video, against one backend process on the same 4-CPU machine as PostgreSQL, Redis and the generator. 5,458 requests, 101 failed (1.85%, all connect timeouts); sign-in median 13.7 s, p95 39.6 s. Spec target SC-007 (about 1,000 concurrent students, half loading media): **not demonstrated**; this was one process on a shared machine, not the Kubernetes deployment, so it is a rig baseline, not a verdict on production capacity.
- Test data was removed afterwards (`seed.mjs --cleanup`); the benchmark files are in `anatolearn/tests/performance/` with a README.

Not run: Firefox and WebKit, the four-programme browser matrix, a staging load test, backend `test:integration` against S3 storage.

## Spec analysis fixes — 6 December 2026

Documentation only. After `/speckit-analyze`: the download flag is named `models.is_downloadable` (checked against the migrated database: boolean, default false) in `data-model.md` and task T016; T032 and `research.md` now cite `anatolearn/k8s/base/hpa.yaml`, which exists; SC-005 and SC-008 are named in the tasks that cover them; tasks T043 (3D interaction smoothness, NFR-6) and T044 (video playback, NFR-9) were added, bringing the list to 44 tasks (7 checked, 37 open). Checked by script: task IDs unique, no remaining `models.downloadable` references. `/speckit-converge` and the remaining analysis findings (undefined reference network, cloud-storage scope) are still open under T038 and T005.

## S3 confirmed as the storage platform — 6 December 2026

Documentation only; no application code changed and no checks run. Owner decision: file storage uses Amazon S3. The spec now treats cloud storage as in scope (new `FR-CS-3`, `FR-CS-4`; the PRD's "future integration/TBC" wording is unchanged and superseded in the spec), the constitution was amended to v1.1.0 (Principle IV, stack and scope constraints), and the plan, research and tasks were updated. New tasks T045 (verify the S3 driver against a real bucket or an S3-compatible service) and T046 (decide API streaming versus presigned or CloudFront-signed delivery) were added; the list is 46 tasks (7 checked, 39 open). Today's S3 evidence is the unit test `tests/s3Storage.test.js` (passing in the backend `npm test` run of the same day) and the code; nothing was run against a real bucket. `docs/PRD.md` was not edited; whether to amend sections 7.5, 8.5 and 12 is still the owner's call (T037).

## PRD amended for S3 and the confirmed targets — 6 December 2026

Documentation only; nothing was run. At the owner's direction `docs/PRD.md` now names Amazon S3 as the storage platform (stack line, FR-50, FR-51, FR-CS-1, FR-CS-2, NFR-23, NFR-24), removes live cloud storage from the out-of-scope list, and sets NFR-7 (a source file up to 50 MB shown within 1 second on a first visit, measured on a GPU PC at 500 Mbit/s or better with at most 20 ms round trip, applied to the delivery copy) and NFR-8 (about 1,000 concurrent students, about half loading a model or video). A dated section at the end of the PRD records the change; requirement IDs are unchanged and the spec was synced. The 1-second target is still unmet (baseline: 1.4 s on localhost without a GPU); task T030 will re-measure at `PERF_NETWORK_MBPS=500 PERF_LATENCY_MS=20` on a GPU machine. T005 is closed; the task list is 46 tasks (8 checked, 38 open).

## S3 delivery path decided: presigned URLs — 6 December 2026

Documentation only; nothing was run and no application code changed. Owner decision for task T046: models, videos and captions will be delivered to browsers through presigned S3 links issued after the existing access checks (models and captions 120 s, video 900 s, never above 3,600 s); downloads stay API-streamed and recorded; CloudFront is deferred. Recorded in `specs/001-anatolearn-platform/plan.md`, the constitution (v1.1.1, Principle IV), the spec (FR-CS-4) and `docs/Deployment.md`, with an accepted trade-off: a link copied within its lifetime works until it expires. The implementation (T047) and its tests (T048) are not started, so the current behaviour is still API streaming with `no-store`. Task list: 48 tasks (9 checked, 39 open). The pod-bandwidth figures quoted when asking for the decision were rough estimates, not measurements.

## Presigned S3 delivery (T047, T048) — 6 December 2026

Implemented. Backend lint clean; `npm test` 60 of 60; `npm run test:integration` 103 of 103 (new: stubbed-S3 presign tests for signed-out, unpublished, other-programme, one-object link, lifetime clamping, downloads still streamed and recorded, and local driver unchanged); `npm run test:cache` 1 of 1. Frontend build, `eslint` and `tsc -b` clean; `test:viewer` 35 of 35; `test:models` 2 of 2; `test:e2e` 7 of 7; new `test:e2e:s3` 1 of 1 (real Chromium against a moto S3-compatible server: model loads through a presigned link). Mutation checks (authorisation bypassed; lifetime fixed at 86,400 s) made the new tests fail, then the code was restored. `test:load` with 30 students on local storage: 231 requests, 0 errors, link step exercised.

Not verified: a real bucket or MinIO (moto ignores bucket CORS and signature checks, so CORS and "bucket unreachable without a link" are untested; T045 stays open), nginx CSP syntax (no nginx here), video playback through a presigned link in a browser, the Docker `test:browser` suite, and the 1,000-student load against S3.

## T045: S3 driver against MinIO — 6 December 2026

MinIO (built from source, single node, server-wide CORS origin list) with the real driver. New `backend/tests/s3.minio.integration.test.js`: 8 of 8 pass (write/stat/list/remove under the prefix; anonymous reads of keys and the bucket refused; a presigned link returns exactly that object with `model/gltf-binary` and `no-store`; Range returns 206 with the right `Content-Range`; another key, a longer lifetime, a forged or missing signature are refused; a 1-second link stops working after 2.5 s; origin gating on object and preflight requests; API streaming with Range and download header). Mutation check: signing the wrong object made 4 of 8 fail. `test:e2e:s3` against MinIO: 2 of 2 (viewer loads the model from the bucket with `X-Amz-Expires=120`; a page on another origin is blocked by the browser while the site origin reads the link). `uploadLimits` 10 of 10 and `fileCleanup` 5 of 5 on `STORAGE_DRIVER=s3` (its disk helper was made driver-neutral; it still passes on local disk). The MinIO tests skip unless `S3_TEST_ENDPOINT`, `S3_TEST_ACCESS_KEY` and `S3_TEST_SECRET_KEY` are set; start MinIO with `MINIO_API_CORS_ALLOW_ORIGIN` set to the test origins.

Not verified, so T045 stays open: the per-bucket CORS rule in `docs/Deployment.md` and the IAM policy (MinIO answers `PutBucketCors` with "not implemented", so only origin gating was tested), a ClamAV scan of an upload to S3 (no scanner here), backup and restore to S3, SSE and versioning settings, nginx CSP syntax, and video playback through a link in a browser.

## T026-T028: caching, owner cache, delivery copy — 6 December 2026

Backend lint clean; `npm test` 63 of 63; `npm run test:integration` 105 passed, 0 failed, 9 skipped (MinIO tests); `npm run test:cache` 2 of 2 (Redis); root `test:e2e` 7 of 7; `test:e2e:s3` 2 of 2 against MinIO; `test:viewer` 35 of 35. New tests: `assetCaching.integration.test.js` (cache-control never public or time-cached, validators, 304, Range, signed-out and other-programme refused, no ownership query on a repeat request, unpublish refused immediately even with a valid ETag), `modelOptimizer.test.js` (round trip keeps triangle count, invalid or non-shrinking input gives no copy, format/size rules), `modelDelivery.integration.test.js` (upload keeps the original, both sizes recorded, copy access-controlled, download returns the original bytes, quota counts both, not an orphan, delete removes both, OBJ gets no copy; passes on local disk and on S3 against MinIO), and an `If-None-Match` 304 test in `s3.minio.integration.test.js`. Mutation checks: public/max-age header, uncached owner lookup, copy not authorised, copy treated as orphan, quota ignoring the copy, delete leaving the copy: all fail the tests. One survived: removing the copy from the shared-file guard on delete, which cannot occur because a copy's path is unique to its model.

Measured on a generated sphere mesh only: a 17.3 MB GLB became 2.9 MB (0.8 s), 4.3 MB became 0.77 MB; `optimize:models` on a 0.67 MB model gave 0.13 MB and a repeat run did nothing. **Not measured:** real anatomy models (textures are not compressed, so texture-heavy models will shrink much less), page-load time with revalidation, the effect of the owner cache on load, and viewer loading of the copy (T029).

## T029: viewer loads the delivery copy — 6 December 2026

Backend lint clean, `npm test` 64 of 64, `test:integration` 105 passed (9 skipped), `test:cache` 2 of 2. Frontend `eslint`, `tsc -b` and `build` clean; `test:viewer` 35 of 35; `test:models` 6 of 6 (new: the optimised fixture decodes with the viewer's own loader and matches the original mesh count, triangle counts and bounding box to 0.1%; it cannot be read without the decoder; source ordering and fallback logic). `test:e2e` 7 of 7; `test:e2e:s3` 2 of 2 against MinIO; new `test:e2e:delivery` 2 of 2 in Chromium on local storage: the viewer fetches the `.delivery.glb` and never the original, and a corrupt copy falls back to the original and still shows the model. Mutation check: removing the decoder from the loader fails the first browser test. Backend `modelOptimizer.test.js` gained a multi-mesh test (three meshes, mesh order and placement unchanged) and the optimiser now refuses a copy whose mesh layout differs.

CSP check: a page served with the nginx policy's `script-src 'self'` could not start the Meshopt decoder (WebAssembly compile blocked); with `'wasm-unsafe-eval'` it worked. nginx itself was not run, so the edited `ops/nginx.conf` line is untested as nginx config.

Not verified: real anatomy models (all fixtures are generated spheres; no texture compression, so texture-heavy models may gain little), the quiz 3D question in a browser (same loader code, no browser test), annotations and region feedback on a delivery copy in a browser (only the mesh order, triangle counts and bounds are checked), loading time improvement (T030 measures it), Safari/Firefox.

## T029 follow-up: browser tests for labels and the quiz 3D question — 6 December 2026

`npm run test:e2e:delivery` now has 4 browser tests, all passing in Chromium on local storage. Added: (1) a teacher places a label by clicking the model (a two-mesh model with only the original), the model then gains a compressed copy, and after reload the page loads the copy, the saved label is not rewritten, and clicking the same pixel opens the label's details (the description text is absent until clicked, so the check depends on the click); (2) a student starts a quiz with an annotation-matching 3D question and the question loads the copy, not the original. Mutation checks: clicking a different pixel fails (1); making the quiz question ignore the copy fails (2). Fixing the test's own mistakes along the way: the response filter matched the link-lookup request, and a failed run left a quiz behind (cleanup now runs in `afterAll`).

Still not verified: region and highlight annotations (projected masks) on a copy in a browser, a quiz question answered and graded on a copy, real anatomy models, Firefox and Safari.

## Access-control tests (T009, T010, T011, T016, T024) — 7 December 2026

Backend lint clean; `npm test` 68 of 68 (adds `routeGuards.test.js`); `npm run test:integration` 115 passed, 0 failed, 9 skipped (MinIO). New tests and what they check:
- **T009 `routeGuards.test.js`:** reads the real Express router. Only the 8 documented public routes sit before the login gate; every other route is behind it and names `authenticate`; the route contract (`contracts/api-routes.md`) and the code list the same routes with the same role guards. It found real drift: the asset routes (`/api/assets/link`, `/models/*`, `/videos/*`, `/resources/*`, `/thumbnails/*`, `/captions/*`) were missing from the contract in table form; fixed.
- **T010 `studentWriteDenied.integration.test.js`:** the 56 teacher-only and admin-only routes listed in the contract (taken from the contract, not the code) are each called by a student against real published content: all 403, no table changed; signed out all 401.
- **T011 `signedOutAccess.integration.test.js`:** with real published files, signed-out requests (no credentials, forged bearer, empty bearer, bad cookie, Range, HEAD) to file routes, the link route, path-traversal variants and the API record routes never return a byte; a signed-in control proves the files are readable; a token is refused after logout.
- **T016 `downloadPermission.integration.test.js`:** new models are not downloadable and every role is refused with nothing logged; only the owning teacher can switch the flag; with it on, student, owner and another teacher get the original bytes and a download record; unpublished or other-programme models are still refused; turning it off refuses again.
- **T024 `adminBoundary.integration.test.js`:** 30 registration attempts with admin-like roles (case, spaces, NUL, array, object, empty) with no, wrong and correct invite code create no account; extra `is_admin`-style fields are ignored; a profile update cannot change a role; student and teacher are refused on every administrator route.

Mutation checks (each fails the relevant test): `authenticate` removed from a route; a route added before the gate; both guards removed from a delete route; `admin` allowed at registration; audit log opened to any user; download flag ignored; permission forced on; `authenticate` removed from the file route. One mutation survived by design: removing only `requireTeacher` from `DELETE /api/models/:id` still leaves the ownership guard refusing students, so that case is caught by `routeGuards.test.js` (guard mismatch with the contract) rather than by T010.

Findings, not changed: (1) an administrator has no programme, so the content layer answers 404 for models, videos and resources: admins cannot view or download programme-assigned content (corrected 7 December 2026: published content shared across programmes passes the read rule for an administrator, checked in T052), which may or may not be intended. (2) The download flag controls the download endpoint only: a signed-in student can still fetch the same file bytes of a published model through the viewer route, which the viewer needs. SC-005 ("a non-downloadable model is never delivered") therefore holds for downloads, not for viewing, and the flag is not copy protection. Both are owner decisions.

## Quiz timer, content consistency and upload rejection (T018, T020, T021) — 7 December 2026

Backend lint clean; `npm test` 68 of 68; `npm run test:integration` 131 passed, 0 failed, 9 skipped (MinIO), 1 todo.

- **T018 `quizTimer.integration.test.js`:** the deadline is server-clock based. Resuming returns the same deadline and saved draft without the answer key, and another student cannot submit. A submit 5 s after the deadline is graded; a second submit is 409. A submit 15 s after is 409 and records no attempt; draft saves are refused (409) and the resumed session is 410. A session whose `session_expires_at` has passed is refused, and untimed quizzes have no deadline.
- **T020 `contentConsistency.integration.test.js`:** deleting a label clears the video link and the video stays, and starting a quiz that uses the label is 409; deleting a model cascades its labels and keeps the video and question; unpublishing hides model and labels from students (404) with data intact, and republishing restores them; video unpublish/delete; a quiz with attempts cannot be deleted (409) while an unused one is deleted with its questions; deleting a teacher leaves the content with no owner.
- **T021 `uploadRejection.integration.test.js`:** valid controls for every accepted format, then refusals (unsupported extension, .uasset message, bad GLB header, bad glTF JSON/version/external URIs, OBJ without faces, non-zip USDZ, zip bombs, path traversal, encrypted archives, bad captions, unexpected field, content/type mismatch, oversized files at 50 MB and 200 MB). Each refusal is 400 with a message, no new row and no new stored file.

Mutation checks: each test fails when the matching rule is weakened (deadline grace, link clearing, publish filter, signature and archive checks).

Runner change: `test:integration` now runs with `--test-concurrency=1`. These suites count rows, files and administrators in shared tables, so parallel files made them fail at random.

Finding, not changed (owner decision): a quiz whose 3D question uses an unpublished model still starts (200). It is recorded as a `todo` test in `contentConsistency.integration.test.js`.

## Attempt visibility (T019) — 7 December 2026

`attemptVisibility.integration.test.js` (7 tests) with real attempts for two students, an owning teacher and a second teacher. A student's `GET /api/students/me/attempts` returns only their own attempts (none for a student with no attempts). Another student's attempt and answers return 404, identical to a missing attempt and without the other student's details. A student cannot list a quiz's attempts (403/404). The owning teacher sees every attempt with student names and the answer key. A teacher who does not own the quiz gets nothing (list not 200, attempt and answers 404). Signed-out requests get 401. `npm run test:integration` is wired to include it.

Mutation checks: the rule is enforced twice (`contentAccess` middleware and the quiz service). Removing either layer alone leaves the tests green, as intended; removing both fails the student-reads-other and non-owner-teacher tests; removing the `student_id` filter on `/api/students/me/attempts` fails the own-attempts test.

## Viewer and programme browser tests (T012, T013, T014, T015) — 7 December 2026

`npm run test:e2e` (Chromium, own backend and Vite server): 16 of 16 pass (the 7 existing tests plus 9 new); frontend `tests/e2e` lint clean. Run with `E2E_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`. The new specs live in `tests/e2e` (the self-contained suite) instead of `tests/browser` (the QA suite for Chrome, Edge, Firefox and WebKit against a running app).

- **T012 `viewer-lifecycle.spec.mjs`:** `probe.mjs` is installed before the app loads and counts live WebGL contexts, canvases, window/document listeners, pending animation frames and observed elements. After three warm-up rounds the viewer is opened and closed 50 times by in-app navigation (no reload); every count is identical to the baseline. The probe is also shown to see a running viewer (1 context, more listeners, frames running). No console errors.
- **T013 `study-mode-labels.spec.mjs`:** Overview mode with a label anchored at the middle of the view; the camera is dragged back and forth so the anchor crosses the middle line repeatedly (checked, so the test is not vacuous). Over about 50 samples no label changes side.
- **T014 `viewer-labels.spec.mjs`:** for a student and a teacher: selecting a label from the list shows its description, marks only that label as selected, moves the mark when another is chosen, offers "Watch" only for the label with a linked video, and plays it (the video's clock advances, no error). Edit, Move and Delete appear for the teacher only. No console or page errors. Not covered: the highlight kinds (projected region and draw) and selecting by clicking in the 3D view for both roles (the click path is covered for a teacher in `e2e-delivery`).
- **T015 `programme-access.spec.mjs`:** one student in each of Physiotherapy, Occupational Therapy, Radiography and Nursing; each programme has a published and a draft model, resource and video, plus shared published and shared draft ones. Each student sees on the 3D viewer, library and videos pages, and in the API lists, exactly their own published and the shared published items; direct requests for other items by id return 404. Switching the header selector, a full reload after switching, query parameters (`program_id`, `program`, `publishedOnly=false`) and the `X-Program-Name` header never add content; the header only narrows the list.

Mutation checks (each fails the matching test and the source was restored): context loss not forced, animation frame not cancelled, events not unbound, resize observer not disconnected (T012); hysteresis band set to 0, giving 17 side flips (T013); edit buttons shown to students, selection mark removed, video source broken, description hidden (T014); programme check removed from `canRead` (all five T015 tests), display filter ignored (the selector test).

Notes: the Vite dev server has no favicon, so that one 404 is ignored in the console check. The specs must not close the shared database pool: all specs in a run use it.

## Caption display in Chromium, Firefox and WebKit (T017) — 7 December 2026

`captions.spec.mjs` passes in all three browsers (2 of 2 each): `npm run test:e2e -- captions`, and with `E2E_BROWSER=firefox` or `E2E_BROWSER=webkit` (new switch in `playwright.e2e.config.mjs`; the default is Chromium). The Playwright Firefox 157 and WebKit builds were downloaded for this after `cdn.playwright.dev` was allowed in the session's network settings; WebKit also needed its system libraries (`npx playwright install-deps webkit`).

What is checked for a student on a video with a WebVTT file: the player has the native `controls`; the `<track>` is `captions`, English, labelled "English captions"; the caption file is fetched with status 200 and `text/vtt`; the track has both cues; with the video paused at 0.5 s the active cue is the first and at 2.2 s the second (these are the cues the native player draws). A video with no captions has no track. No page errors.

Browser difference (expected behaviour, not a defect): Chromium and Firefox switch the default track on straight away. WebKit leaves it off (`disabled`) until it is chosen, because it follows the viewer's caption preference (in Safari "Automatic" shows captions only if the system setting asks for them); the track is offered in the controls, and when set to `showing`, as the caption menu does, the file loads and the cues work. The test sets that state for WebKit. Students on Safari therefore turn captions on from the player's CC menu unless their system captions setting is on.

Mutation checks (the Chromium test fails, source restored): the `default` attribute removed; the track not rendered.

Not covered: the pixels of the caption text drawn by each native player, and Safari on macOS (Playwright's WebKit is not Safari). Observation: WebKit logged "Importing a module script failed" from the Vite dev server around page loads; the tests were not affected and it was not investigated.

## Cross-browser core flows in Chromium, Firefox and WebKit (T036) — 7 December 2026

Results of the self-contained browser suite (`playwright.e2e.config.mjs`, own backend and Vite server, local Postgres): Chromium 23 passed; Firefox 157 (Playwright build) 21 passed, 2 skipped; WebKit (Playwright build, not Safari) 21 passed, 2 skipped. The two skips are the passkey tests, which use Chromium's DevTools virtual authenticator, so passkeys on Firefox and Safari need a manual check with a real device. Run with `npm run test:e2e` (Chromium), `E2E_BROWSER=webkit npm run test:e2e`, and `E2E_BROWSER=firefox E2E_HEADED=1 xvfb-run -a npm run test:e2e`.

New `core-flows.spec.mjs`: a student in each of Physiotherapy, Occupational Therapy, Radiography and Nursing signs in, sees their own programme in the selector, opens a model from the gallery and selects a label, plays the linked video from the label and from the Videos page, takes a quiz (answer, confirmation step, "You scored 100%"), sees the programme's library material and none from the other three, and signs out; a teacher signs in, reaches Upload Model and sees models, quizzes and library items. No console or page errors are allowed (the WebKit exceptions below are the only ones). The QA config (`playwright.config.mjs`, Docker app) already had Chrome, Edge, Firefox and WebKit projects; it now takes `QA_PROGRAMME=1..4`, passed to the fixture as `QA_PROGRAM_ID` (the fixture script was run directly for programme 3, and refuses 9). The QA suite itself was not run: it needs the Docker development app and no Docker daemon is available in this environment.

Browser differences found:
- **Firefox, no WebGL when headless:** a headless Firefox in a container without a GPU cannot create a WebGL context, so the 3D viewer shows its "3D rendering is unavailable" message (the app handles it). Headed Firefox under a virtual display gets software WebGL 2, so the suite runs it that way (`E2E_HEADED=1`).
- **WebKit, sporadic failed fetch (open):** about once per run of five flows one same-origin GET to `/api/programs` fails with "Fetch API cannot load ... due to access control checks"; the app shows its could-not-connect state and carries on. The request is not reported as cancelled by the test tool and the page was settled, so the cause is not known. One possibility is a keep-alive connection that the dev proxy or Node's default 5 s keep-alive had just closed; not verified. The flow test records it as an annotation (`webkit-sporadic-fetch-failure`) rather than failing; every other error fails. Worth checking on real Safari and behind nginx.
- **WebKit, WebGL context warnings:** opening and closing the viewer 50 times makes WebKit warn "too many active WebGL contexts" and "loseContext: context already lost", because it frees a context that was lost on purpose only when it collects garbage. The leak counts are identical to the baseline, so the viewer has let go of everything. The lifecycle test counts these two warnings in an annotation for WebKit only.
- **WebKit, aborted imports:** navigating away while a lazy page chunk is still loading logs "Importing a module script failed". The tests now open pages through `go()` in `helpers.mjs`, which waits for the page to settle first.
- **Quiz result is a page, not a dialog:** submitting is two steps (Submit Quiz, then the confirmation page's Submit Quiz) and the result page has "Back to Quizzes". The older QA test `tests/browser/accessibility.spec.mjs` expects a dialog and one submit step; it should be checked the next time the Docker suite runs.
- Captions: see the T017 section (WebKit leaves the default caption track off).

Not covered: real Safari on macOS and iOS (manual), Edge (it is Chromium), passkeys outside Chromium, and the 3D viewer's rendering quality in each engine (only that it loads, selects labels and shows no errors).

## TypeScript strict mode (T034) — 7 December 2026

Frontend `tsc -b` passes with zero errors; ESLint clean; `npm run build` succeeds; `npm run test:viewer` 35 of 35.

Finding: the plan and research note R3 said `strict` was not enabled. It was in effect all along: TypeScript 6.0.3 turns `strict` on by default, and a deliberate `const x: string = null` failed `tsc -p tsconfig.app.json` with no flags. Running with `--strict` gave 0 errors over 618 source files, so no batches by folder were needed.

Changes: `"strict": true` is now written out in `tsconfig.app.json` and `tsconfig.node.json`, so the setting no longer depends on the compiler default. Also enabled `noImplicitReturns` (0 errors) and `noImplicitOverride` (3 errors, fixed with `override` on `ErrorBoundary`'s `state`, `componentDidCatch` and `render`; behaviour unchanged). Checked and left off: `noUncheckedIndexedAccess` (43 errors) and `exactOptionalPropertyTypes` (33 errors); `useUnknownInCatchVariables` is already covered by `strict`. The backend is JavaScript and is not type checked.

## Downloaded models: labels and metadata (T023) — 7 December 2026

`modelDownloadMetadata.integration.test.js` (4 tests) passes; backend lint clean. A GLB with copyright, scene, node and mesh names and extras, and an OBJ with comments, object and group names and material reference, are uploaded, made downloadable and downloaded by a student and the owning teacher: the bytes are identical to the upload and every piece of metadata reads back. With a compressed delivery copy present the download is still the original. Labels added in the app (two on the GLB) are not in the downloaded bytes (documented limit). The annotation export returns label, description, colour and position as JSON, and CSV with formula-looking labels neutralised; students and signed-out requests are refused, and another teacher gets 404 for a draft they do not own.

Mutation checks (each fails a test, source restored): download served from the delivery copy; export open to students; CSV formula escaping removed.

Result: FR-48 is met for the metadata a file already carries; embedding the app's labels in the downloaded file is not built and is recorded as an owner decision in `docs/3d_model_tools.md`. Not tested: USDZ and glTF-with-companions downloads (the same stored-original code path), S3 storage (the download streams the same object).

## Storage adapter boundary (T035) — 7 December 2026

Backend lint clean; `npm test` 72 of 72 (adds `storageBoundary.test.js`); `npm run test:integration` 142 passed, 0 failed, 9 skipped (MinIO), 1 todo (the owner-decision quiz test); the new `uploadStaging.integration.test.js` is skipped there. With STORAGE_DRIVER=s3 against MinIO (built from source, bucket `t035`): `s3.minio.integration.test.js` 9 of 9, `modelDelivery` 2 of 2, `uploadRejection` 6 of 6, `modelDownloadMetadata` 4 of 4, `uploadStaging` 2 of 2.

What changed: the adapter already had stage-then-commit (`persist`), so the remaining direct file-system code was small. `storage.js` gains `stagingStorage(where, name)` (multer's disk storage with the staging folder under the upload root) and `discardUpload(file)`. `middleware/uploads.js` and the model and resource services no longer import `fs`; `assets.service.js` uses `storage.resolveAsset` for its local path check instead of its own copy. Behaviour is unchanged. `zipGuard.js` and `scan.js` still read the staged file while it is validated and scanned, and `migrate.js` reads SQL files; they do not store or serve teaching assets.

Guards: `storageBoundary.test.js` reads the source and fails if a file outside that short allow-list uses `fs`, `resolveAsset` or the storage roots, or if an allow-list entry has gone stale. `uploadStaging.integration.test.js` (S3 mode only) checks the staging folder is identical before and after accepted, refused and failed uploads and that nothing is kept on local disk.

Mutation checks (source restored): `fs` added to a service, `storage.ROOT` used in a service, `fs` put back in `uploads.js` (all fail the boundary test); staged file kept after the S3 copy and the failed-request cleanup removed (both fail the staging test). Removing only the validation-failure discard in the model service is not caught by itself, because `cleanupFailedUpload` removes the file for any failed request too; removing both is caught. That first staged-file mutation passed every existing test, which is why the staging test was added.

Not covered: a real S3 bucket (MinIO only), ClamAV on S3 uploads, and the video upload route in S3 mode (it uses the same staging and discard code; the staging test exercises models and resources).

## Architecture reconciled with the manifests (T037) — 7 December 2026

Backend lint clean; `npm test` 72 of 72; `npm run test:integration` 145 passed, 0 failed, 11 skipped (MinIO only), 1 todo.

What changed: `docs/Architecture.md` now names the real dependency versions from `package.json` and `backend/package.json`, the 20 modules, 109 registered routes (8 public), 27 migration files (001 to 026, two share 023), 22 tables, and the current page, component and hook counts. Stale statements were fixed (local-only storage, "001..009" migrations, test counts, bundle sizes). `plan.md` said 25 migrations; it now says 27 files, 026 highest. The PRD amendment for S3 and the performance targets (research R6) is reflected in the intro, the diagram and section 13.

Guard: `backend/tests/docsManifest.test.js` (3 tests, in `test:integration` because it loads the app) fails when a version named in the stack table differs from a manifest, when a runtime dependency is missing from the table, when the module list or count, migration count and range, or route counts are wrong, or when a tsconfig file stops being strict.

Mutation checks (doc restored each time): an old Tailwind version, a wrong module count, a wrong route count, a wrong migration count, and a dependency removed from the table each fail the test.

## Analyze and converge (T038) — 7 December 2026

`/speckit-analyze` (read-only) over spec, plan, tasks, data-model and the constitution: no constitution conflicts, every FR and SC is covered by a task or an existing test, the contract lists 109 routes and the app registers 109, and the constrained fields named in tasks (`Model.is_downloadable`, `Annotation.model_id`, `Video.annotation_id`, `Attempt.student_id`) exist in the migrations. One stale item was fixed: `data-model.md` said migrations 001-025 (now 001-026, 27 files). Low findings left as they are: FR-50, FR-51, FR-CS-1 and FR-CS-3 overlap in wording.

`/speckit-converge` appended Phase 11 (T049 to T053) for work the code does not yet satisfy: label embedding in downloads (FR-48), a quiz with an unpublished model's 3D question (NFR-25), the WebKit `/api/programs` fetch failure (SC-008), spec wording on the download flag and administrator access (FR-20, FR-ADM-2), and a re-run once T039 to T045 and T049 to T052 close. No hooks are registered.

T038 was run while T039 to T045 are still open, so it covers the current state only; T053 repeats it.

## WebKit sporadic `/api/programs` failure (T051) — 7 December 2026

Not reproduced, cause still unknown. Tried in WebKit (Playwright build): 7 runs of the five core flows (35 flows), 3 full suite runs (21 passed, 2 skipped each), and 3 probe sessions of 25 to 40 page loads each with idle gaps of 4.9, 5.0 and 5.1 seconds (the Node keep-alive default is 5 seconds), no gap, 150 ms and 400 ms between loads (navigating while a page is still loading). Every `/api/programs` request succeeded and no "access control checks" message appeared.

Ruled out: a navigation that cancels an `/api/` fetch does not produce this message (it logs "Load request cancelled" for fonts and lazy chunks only), and an idle keep-alive connection did not fail at the 5 second boundary. CORS is not involved for same-origin GETs; the backend allows the e2e origin.

Change: the flow test now also records, for WebKit, any failed `/api/` request with its method, URL, the engine's error text and the time (annotation `webkit-api-request-failed`), next to the existing `webkit-sporadic-fetch-failure` one, so the next occurrence explains itself. The tolerance for the one known message stays, because it was seen before and removing it could fail a run for a cause outside the app.

T051 stays open until the failure is seen with those details or has not appeared in a further set of runs, and until real Safari and nginx have been tried.


## Quiz with an unavailable 3D model (T050) — 7 December 2026

Backend lint clean; `npm test` 72 of 72; `npm run test:integration` 146 passed, 0 failed, 11 skipped (MinIO only), 0 todo (the todo became a passing test).

What changed: `startQuiz` now checks the model of every 3D question (`repository.findModelAccess`, same `canRead` rule as everywhere else). If a model is unpublished, deleted or in another programme, the start answers 409 with "This quiz has a 3D question whose model is not available right now. Ask your teacher to fix the quiz." and no session is created. The quiz list already shows API 4xx messages, so the frontend is unchanged. Choice made: block the start rather than skip the question, because skipping silently changes the score and the number of questions the student was told about.

Test: `contentConsistency.integration.test.js` asserts the 409, the message, that no session row exists, that the quiz starts once the model is published, and that a model moved to another programme refuses the start again.

Mutation checks (source restored): guard switched off, access check reduced to "model exists", and access check reduced to "published" (ignores programme) each fail the test.

Not covered: a teacher previewing their own quiz (students only start quizzes), and a quiz already in progress when its model is unpublished (the open session keeps its snapshot).

## Spec wording on the download flag and administrator access (T052) — 7 December 2026

Backend lint clean; `npm test` 72 of 72; `npm run test:integration` 149 passed, 0 failed, 11 skipped (MinIO only), 0 todo (adds `contentAccessSemantics.integration.test.js`, 3 tests).

Checked in code before writing the wording: the download flag is enforced by the download endpoint (403 for every role while off) and the viewer still streams the readable model, so "not downloadable" means no supported download of the original. For administrators, programme-assigned content answers 404 but published content shared across programmes (no programme) passes the read rule, so an administrator can fetch it by API; the earlier finding "admins cannot view content" was too broad and is corrected in the T010 section.

Docs: spec Assumptions (two dated clarifications) and SC-005 reworded; `docs/api_endpoints.md` download section aligned. Requirement text FR-20, FR-ADM-1 and FR-ADM-2 is unchanged (it carries the PRD wording).

Mutation checks (source restored): download flag ignored (fails two tests), administrator allowed to read everything, administrator allowed to read nothing (each fails the admin test).

Owner question left open: should an administrator be refused shared content through the API too? No code was changed.

## Labels embedded in downloaded GLB files (T049) — 7 December 2026

Backend lint clean; `npm test` 75 of 75 (adds `glbLabels.test.js`); `npm run test:integration` 150 passed, 0 failed, 11 skipped (MinIO only).

What changed (FR-48 built, not only documented): `backend/src/glbLabels.js` rewrites a GLB's JSON chunk to add the model's labels under the root `extras.anatolearn` (id, type, label, description, colour and the label's own data, minus the rebuildable `cachedGeometry`), pads the chunk to four bytes, fixes the header length and leaves the binary chunk untouched. `downloadModel` calls it for `.glb` files that have labels, reading the labels fresh from the database, and sends the result with `Content-Type: model/gltf-binary`. A GLB without labels, glTF, OBJ and USDZ are sent as uploaded; a GLB above `DOWNLOAD_EMBED_MAX_MB` (default 100) or one the rewrite refuses is also sent as uploaded. The stored original is never changed and the download is still logged. New response kind `buffer` in `http/controller.js`.

Tests: `glbLabels.test.js` (3 unit tests: result readable by glTF-Transform with extras merged and cached geometry dropped, binary chunk byte-identical, non-GLB or damaged input refused). `modelDownloadMetadata.integration.test.js` now asserts, for a student and the owner, that the labels are in the downloaded GLB, the geometry and every existing name and extra are intact, a deleted label disappears from the next download, a GLB with no labels is byte-identical, an OBJ with a label is byte-identical, and a file over the size limit is the original.

Mutation checks (source restored): chunk padding removed, header length not updated, binary chunk dropped, existing extras overwritten, cached geometry kept, embedding switched off, size limit ignored: each fails a test. Embedding allowed for every extension survives alone because `embedLabels` itself refuses anything that is not a GLB (two layers).

Not covered: a GLB that uses extensions the viewer needs decoders for is rewritten without decoding (JSON only), so it is safe, but no test loads such a file; real S3 downloads of GLB (the S3 path reads the object into memory the same way; MinIO tests do not cover it); label positions are in the viewer's coordinate space and no test checks them against another application.

## Second analyze and converge pass (T053) — 7 December 2026

Read-only `/speckit-analyze` over spec, plan, tasks, data model and constitution after T049 to T052: no constitution conflicts; task ids are unique and consecutive; 38 checked before this pass; the FRs without a task of their own (FR-12, FR-27, FR-30, FR-34 to FR-45, FR-49) sit inside the user-story goal ranges and were built before this phase. The spec's FR-48 assumption line already matches the new GLB embedding. No hooks are registered.

`/speckit-converge` appended T054: no end-to-end test covers SC-004 (a teacher uploads a model, places a label, links a video and publishes in one session through the interface; today only the API and the viewer-label flow are tested). Everything else the code does not yet meet is already an open task: T004 (Docker QA suite), T022 (`.uasset` decision), T030 to T033 (GPU and staging measurements), T039 (backup restore), T040 to T045, T051 (WebKit failure, not reproduced).

T053 was run while T039 to T045 and T051 are still open, so it covers the current state; run it again when they close. Totals: 54 tasks, 39 checked, 15 open.

## Teacher journey end to end (T054) — 7 December 2026

`tests/e2e/teacher-journey.spec.mjs` (1 test, SC-004, FR-30, FR-35, FR-36, FR-37, FR-40, FR-44) passes in Chromium, Firefox (headed under xvfb) and WebKit; the full self-contained Chromium suite is 24 of 24; lint clean. No application code changed.

The flow, all through the interface with two browser sessions: a teacher uploads a GLB (it starts unpublished), places a label in the viewer, uploads a video, links it to the label in the video editor, and publishes the video and the model. Before publishing, the student does not see the model in the gallery or the video in the list, and the model's API answers 404 for them. After publishing, the student finds the model, selects the label, reads its description, opens the linked video from the label and plays it. Console and page errors from both sessions must be none. The test creates its own users and removes its model, video and files afterwards.

Mutation checks (source restored): the video's link left out of the save request fails the test; the student read rule ignoring publication fails the "unpublished: the student cannot open it" step. Turning off only the gallery's published-only filter does not fail it, because the server filters the list too (two layers). The first version of the "not visible before publishing" check passed vacuously (it ran before the list had loaded); it now waits for the page to settle and also asks the API.

Not covered: the 60 second one-session time in SC-004 is not timed (the flow takes about 12 seconds in the test, with a small model and clip); adding a quiz to the journey; labels placed by drawing a highlight region.

## Question bank and teacher materials (T040) — 7 December 2026

Backend lint clean; `npm test` 75 of 75; `npm run test:integration` 156 passed, 0 failed, 11 skipped (MinIO only). Two new files: `questionBank.integration.test.js` (3 tests, FR-42a, FR-42b) and `libraryMaterials.integration.test.js` (3 tests, FR-49a to FR-49c, FR-23 to FR-25).

Question bank, verified: a teacher saves multiple-choice and open-ended questions to the bank under body systems, the list is ordered by body system, an entry can be regrouped by editing its category, entries are drawn into another quiz as independent copies (text, options, key, model answer and category carried over), the source quiz is unchanged, editing or deleting a bank entry leaves the copies as they were, and a student can start a quiz made of drawn questions and never receives the model answer. The bank is private: another teacher does not see the entries and cannot draw, edit or delete them (403) or bank questions from a quiz they do not own (404); students get 403 and signed-out requests 401.

Gaps found and fixed (the new test fails on the code before the change):
- A 3D question could be saved to the bank. The bank does not store its model or labels, so drawing it into a quiz produced a question with no configuration and starting that quiz answered 500 for students. The quiz screen already hid "save to bank" for 3D questions; the server now enforces it: saving a 3D question or editing a bank entry into a 3D format answers 400, drawing a 3D bank entry into a quiz answers 409.
- A body system longer than the 100 characters the column holds was a database error (500) when saving to the bank, editing a bank entry or adding a quiz question. It is now a 400 (`validQuestion`, bank service); exactly 100 characters is accepted.

Teacher materials, verified with no gap: a teacher uploads a PDF, an image, a Word document and a link, each for a programme or shared; new material starts unpublished and is hidden from students and from other teachers' lists; once published a student sees their programme's material plus shared material and can open the file only then (another programme's file 404, signed out 401); unpublishing hides it and its file again; moving a material to another programme, to all programmes or back changes visibility at once, an unknown programme is refused and leaves the assignment as it was; the header programme selector narrows what a teacher sees and grants a student nothing; a link's address can be edited but only http or https is accepted (also on upload); another teacher and students cannot edit, publish, move or delete (403/404); deleting removes the stored file.

Mutation checks (source restored): read rule ignoring programme, read rule ignoring publication, link scheme check off, ownership check removed from the publish route, header filter removed (each fails a materials test); bank import format guard off, bank list owner filter removed (each fails a bank test). Bank edit format guard alone survives because `validQuestion` also refuses a 3D entry that has no configuration (two layers).

Not covered: the bank screen in the browser (categories typed into a free-text box, no fixed list of body systems; the spec lists examples only); drawing a bank question into a quiz that already has attempts (refused by the existing editing rule, tested elsewhere); materials above the upload limits (T021).

## Usability and visual pass, 375, 768 and 1440 px, light and dark (T041) — 7 December 2026

New `tests/e2e/visual-pass.spec.mjs` (11 tests) in the self-contained e2e suite; the whole Chromium suite is 35 of 35; frontend lint, `tsc -b` and the production build are clean. Screenshots of every page and combination go to `VISUAL_PASS_DIR` (default a temporary folder) for a human look; I looked at a sample of them.

What is checked for a student and a teacher, at each of 375 x 812, 768 x 1024 and 1440 x 900, in the light and the dark theme (applied through the stored theme setting and confirmed on the page): Dashboard, 3D Viewer gallery, Videos, Quizzes, Library, Search and Profile. For each: the document does not scroll sideways (NFR-5); the main navigation lists the same items on every page (the five sections at 1440 px, the full menu behind the toggle at 375 and 768 px, NFR-2); axe finds no WCAG 2.1 A or AA violation (QG-2, QG-3, NFR-29 for opaque text); there are no console or page errors; the selected programme name is not clipped; on a phone the upload button sits under the title on Models, Videos and Library. Also: the viewer with a label selected at each size and theme (axe, no overflow, no errors), and the Tab key reaching at least six controls on each of five pages in both themes, each showing a focus outline or ring (NFR-3; label selection, video play and quiz feedback are covered by the viewer-label, core-flow and quiz tests).

Translucent viewer panels (NFR-29): every text element on a translucent background (the label list, the details panel, the controls hint, the study-mode labels) is measured against the panel's own colour composited over pure white and over pure black, the worst backgrounds a 3D scene can show through an 80 to 95 percent opaque panel. Lowest measured ratio: 7.55:1 in light and 5.16:1 in dark ("Left Mouse: Rotate" hint over white), against a 4.5:1 requirement, from 28 to 32 measurements per size and theme. Colours are resolved through a canvas because the styles compute to `oklab`/`oklch`.

Findings and fixes (both found by the pass, both fixed; the new checks fail on the code before the change):
- At 375 px the programme selector cut "Physiotherapy" to "Physiotherap" (a fixed 120 px maximum). It is now up to 150 px, ellipsised when longer, and carries the full name as its tooltip.
- At 375 px the Models header squeezed the upload button beside the title ("+" on a line of its own), unlike Videos and Library. The Models header now wraps like them and the button no longer breaks.

Mutation checks (source restored): a forced 900 px wide main area fails the overflow check; light grey paragraph text fails axe colour contrast; focus outlines and rings removed from every control fail the focus check; panel backgrounds at 30 percent opacity fail the translucent-panel check (1.3:1 to 1.9:1); the clipped selector and the button position fail on the pre-fix source. The same-navigation check is not mutated: the navigation is one shared component, so it can only differ if a page stops using it.

Not covered: real devices and Safari; browsers other than Chromium for the visual checks (the viewer and core flows run in all three engines elsewhere); landscape phone sizes; text zoom and browser zoom; the Users (administrator) page and the quiz-taking screen at the three sizes; screen-reader behaviour beyond axe; whether the layout is pleasant to use, which only people can say. The 1,000-student load, GPU smoothness and video measurements are other tasks (T030 to T033, T043, T044).

## Importing models from other tools and Sketchfab (T042) — 7 December 2026

New `backend/tests/importSources.integration.test.js` (5 tests, in `test:integration`) and `tests/e2e/import-sources.spec.mjs` (4 tests; the Chromium e2e suite is now 39). Fixtures are built, not downloaded: `makeSketchfabGlb.js` makes a GLB with the shape Sketchfab writes (generator string, rotated root with a 0.01 scale, meshes under scaled nodes, a textured material with `KHR_texture_transform` and emissive strength, an embedded PNG).

Accepted and checked: the Sketchfab-style GLB (stored byte for byte, delivery copy recorded, smaller, fetchable, keeps nodes, rotation and texture); an upper-case `.GLB`; OBJ with CRLF lines, texture coordinates, normals, a material reference and relative indices; a self-contained glTF with and without a byte order mark; USDZ. In the browser a student opens the Sketchfab-style GLB (original and compressed copy), the BOM glTF and the OBJ, with no alert, no console or page error and more than 0.5% of the canvas drawn in colours different from the background.

Refused with a clear message and nothing stored: a Sketchfab zip, a glTF with external files, `.fbx .blend .dae .stl .ply .3ds .step`, `.uasset`, glTF 1.0, glTF JSON saved as `.glb`, a zip saved as `.glb`, a truncated GLB.

Gaps found and fixed (the new tests fail on the code before): OBJ faces with relative indices were refused; a glTF with a byte order mark was refused as invalid JSON; a zip was told "Only GLB, glTF, OBJ and USDZ" with no hint about what to do.

Mutation checks (source restored): OBJ face pattern back to positive indices only (2 tests fail); byte order mark not stripped (2 fail); every refusal using the generic message (2 fail). Backend lint clean; `npm test` 75 of 75; `npm run test:integration` 161 passed.

Not covered: files downloaded from Sketchfab itself (no network use, shapes only); OBJ with its `.mtl` and textures (not supported by design, noted in the docs); Draco- or KTX2-compressed GLB from other tools (the viewer has the decoders, but no fixture); large exports near the size limit.

## Backup and restore, run without Docker (T039, partial) — 7 December 2026

`ops/Backup.ps1 -VerifyRestore` and the Kubernetes CronJob could not be run: this environment has no Docker daemon, no PowerShell and no AWS CLI or bucket. T039 therefore stays open. What was run instead is the same shell code those paths call, against a local PostgreSQL 16 (a scratch copy of the development database with 8 users, 7 models and 3 videos added) and 64 asset files copied from the e2e public folder.

- **`ops/snapshot.sh backup` then `verify` (the script `Backup.ps1` runs in the operations container):** the dump, asset archive, hash list and counts file all pass `sha256sum -c`; the dump restores with `--exit-on-error` into a new `restore_snapshot_*` database; the archive extracts and every asset hash matches; the restored counts (users 8, models 7, videos 3, quizzes 0, resources 0, attempts 0) are byte-identical to the counts taken at backup.
- **Failure controls (each exits 1):** one byte changed in a stored asset or in the dump, with the checksum list left alone, fails the checksum step; one asset byte changed with the checksum list rewritten to match fails the per-asset hash check (`model-1812.png: FAILED`); a changed count with a consistent checksum list fails the `cmp` of counts; a truncated dump fails `pg_restore`; verifying a snapshot that was already verified refuses to overwrite its database or folder.
- **`ops/backup/backup.sh` (the CronJob and Compose backup loop) and `ops/restore-test.sh`:** run with `BACKUP_ONCE=true` and a stand-in `aws` command that copies to a local folder. A dump was written under `backups/db-<timestamp>.dump`, the restore test downloaded the newest one, restored it into a throwaway database and printed the row counts, then dropped the database. With no backups it prints "No backups found"; with a missing database the backup logs `backup failed` and writes no `last-backup-ok` marker.

Not verified: the real S3 upload and download (instance role, region, hop limit, lifecycle rule), the PowerShell wrapper (stopping and restarting the backend around the snapshot), the Compose `operations` and `backup` containers, the Kubernetes CronJob, and restore time against SC-010 and NFR-15. `restore-test.sh` exits 0 even when `backup.sh` has logged a failure earlier, so a failed backup is only visible through the missing marker file and the container health check. Run `./ops/Backup.ps1 -VerifyRestore` and the `restore-test.sh` command in docs/Deployment.md section 13 on the staging host to close T039.

## 3D interaction smoothness (T043, partial) — 7 December 2026

New `tests/performance/viewer-interaction.spec.mjs`, run by `npm run test:perf` with the model load-time benchmark; it reports and fails only with `PERF_ENFORCE=1`. It samples every animation-frame interval while a student idles, orbits, zooms, pans and selects labels on the synthetic 50 MB model (about 2.1 million vertices, not indexed). Rig: software-rendered Chromium (SwiftShader), 1280 x 900, one 4-CPU machine also running PostgreSQL and the servers. Page errors during the run fail the test.

| Gesture | 50 MB: fps | median / 95th percentile / longest frame (ms) | 1 MB control: fps |
|---|---|---|---|
| idle | 16.5 | 66.6 / 66.7 / 66.7 | 60 |
| orbit | 16.3 | 66.6 / 66.8 / 83.4 | 60 |
| zoom | 14.8 | 66.7 / 83.4 / 116.7 | 60 |
| pan | 16.1 | 66.6 / 66.8 / 100 | 60 |
| label selection | 15.2 | 66.7 / 83.3 / 100 | 59.5 (longest frame 33 ms) |

Reading: with a 1 MB model the rig holds 60 fps in every gesture, so the roughly 15 fps with the 50 MB model comes from drawing that model in software, not from the rig or the test. Gestures cost almost nothing over idle: the viewer redraws continuously (idle is as slow as an orbit), so frame time is set by drawing the model, not by the interaction. Longest frames were 83 to 117 ms, no stalls over a quarter of a second. These numbers describe software rendering only and say little about a lab PC with a GPU.

Checks: enforce mode with the 30 fps floor fails (orbit 16.3), and with a floor of 5 it passes. Lint clean.

Left open: the run on a machine with a GPU (the number NFR-6 and SC-006 are about); the owner's definition of smooth (a frame-rate floor and the hardware it applies to); real anatomy models, which are usually indexed and far lighter than this synthetic one; whether the viewer should draw only when something changes (it redraws every frame while idle, which costs battery on laptops and phones). The last is a design question for the owner and the code is unchanged.

## Video playback responsiveness (T044, partial) — 7 December 2026

New `tests/performance/video-playback.spec.mjs`, run by `npm run test:perf`; it reports, and fails only with `PERF_ENFORCE=1`. Video: 20.5 MB, 60 s, 1280 x 720 VP8 WebM made by ffmpeg (about 2.7 Mbit/s, noisy content so it does not compress away). Rig: Chromium on the same 4-CPU machine as the backend (local storage), a fresh browser context per run, 10 s of playback watched, 20 ms added latency when throttled. Range "stripped" means the test removes the `Range` header from the browser's requests, so the server answers 200 with the whole file.

| Network | Range | First frame (ms) | Playing (ms) | Stalls | Seconds played in 10 s | Seek to middle (ms) |
|---|---|---|---|---|---|---|
| localhost | allowed | 524 | 967 | 0 | 10.1 | 46 |
| localhost | stripped | 598 | 869 | 0 | 10.1 | 86 |
| 20 Mbit/s | allowed | 984 | 1,000 | 0 | 10 | 106 |
| 20 Mbit/s | stripped | 5,454 | 5,472 | 0 | 1.3 | 4,303 |
| 4 Mbit/s | allowed | 2,385 | 2,409 | 0 | 9.9 | 393 |
| 4 Mbit/s | stripped | 24,644 | 24,667 | 0 | 0 | 23,861 |

Reading: with Range requests the first visit starts in about 1 s at 20 Mbit/s and 2.4 s at 4 Mbit/s, never stalls, and a seek lands in 0.4 s or less. Without Range, on a slow link, the first frame takes 5.5 s at 20 Mbit/s and 24.6 s at 4 Mbit/s (about the time to download most of the file), and the picture does not advance for the next several seconds although the browser reports it has enough data (ready state 4); in the 4 Mbit/s run it had not moved after 10 s. Seeks wait just as long. The cause is not identified: the likely one is that this WebM keeps its index at the end of the file, so without Range the browser must fetch the whole file before it can play, but that was not confirmed. The result is what matters for operations: **Range support end to end is what keeps first-visit video responsive**, which is why `docs/Deployment.md` requires proxies and the CDN to pass Range and why the S3 streaming path honours it. Stall counts are 0 everywhere because no run started playing and then ran dry; the slowness shows up as late start instead, so time to first frame and seconds played are the numbers to watch.

Checks: the test fails if Range headers are sent when stripped, or not sent when allowed (4 partial 206 responses were seen in each allowed run); enforce mode fails at 4 Mbit/s against the 2,000 ms placeholder (2,319 ms in that run). Lint clean.

Left open: the owner's acceptance numbers (first-frame time, stall count and the network they apply to); H.264 MP4, the format teachers are most likely to upload (this Chromium build is run with the test's WebM only); the real S3 or CDN path (local disk here); a video whose index is at the start of the file, to confirm the cause above; captions (T017 covers them).

## WebKit behind nginx (T051, second attempt, still partial) — 8 December 2026

New opt-in mode in `playwright.e2e.config.mjs`: `E2E_NGINX=1` (after `npm run build`) serves the production build through the repository's own `ops/nginx.conf` instead of Vite, with only the port, web root and upstream substituted, so API calls go through the proxy rules production uses. The nginx access log confirmed `/api/programs` answered 200 on every request. Run as `E2E_NGINX=1 E2E_BROWSER=webkit npx playwright test -c playwright.e2e.config.mjs core-flows` (needs an `nginx` binary). Chromium passes the five core flows in both modes.

**The `/api/programs` failure did not appear.** WebKit behind nginx: 10 runs of the five core flows (50 flows), 40 repeats of the Nursing flow and 30 more with four busy CPU loops, 120 flows in all, none with "access control checks" and no `webkit-api-request-failed` annotation. With the 35 flows and probes of 7 December that is about 155 flows without the original failure, so it may have been specific to that day's run or machine load. It is not shown to be fixed, and real Safari has still not been tried (no Mac or Safari in this environment).

**Other WebKit flakes found while looking (not the T051 symptom, not caused by nginx; each also seen under Vite):**
- **Quiz answer not registered (1 of about 120 flows):** in the Nursing flow, `Space` on the focused "Femur" radio left it unchecked for 10 s. The flow test now focuses the radio and asserts focus first, so a repeat shows whether focus or the key press was lost. Could not be reproduced in 70 further repeats.
- **Model upload form says "Title is required." (roughly 1 in 4 WebKit runs of `teacher-journey.spec.mjs`):** after the title is filled and a file chosen, clicking Upload answers "Title is required." and the field is empty. Probes showed the field's value and the value React last rendered were both correct just before the click in every run, including the failing ones, so the loss happens at or after the click. It also happens with `ModelGallery.tsx` from before the T041 layout change (1 of 8), so T041 did not cause it. Adding request and console listeners to the test made 26 of 26 runs pass, so observation changes the timing and the cause is not found. T054's note that this journey passes in WebKit holds for the run on 7 December only; treat it as flaky (about 25%) in WebKit until explained. Possible real-user impact on Safari: a teacher could see "Title is required." after typing a title; not confirmed outside the test tool.
- **Visual pass in WebKit (2 tests, every run):** the Tab-key focus-indicator check reports the "Selected programme" and "Body system" selects as having no visible focus indicator (24 findings). That spec was written and recorded for Chromium only; WebKit draws focus on native selects in its own way, which the computed-style check may not see. Not verified by eye in Safari.

Result: T051 stays open. Still to do: real Safari on a Mac, a longer run of the core flows in WebKit if the `/api/programs` failure is seen again, and finding the cause of the upload-form flake (try a Playwright trace with `--trace on` and a slowed CPU, or a Mac).

## WebKit flakes explained and fixed (T051 closed) — 8 December 2026

**Cause of the sporadic `/api/programs` failure (found, reproduced, fixed).** A full page load (`page.goto`, a reload, typing a URL) cancels any request the old page still has in flight. WebKit reports that as the page error "Fetch API cannot load <url> due to access control checks" for whichever `/api/` request was pending (seen for `/api/programs`, `/api/announcements` and `/api/videos/<id>`); Chromium says nothing. nginx logged the cancelled requests as 499 (client closed). It is not CORS, not Node's keep-alive and not nginx. Found by reading a Playwright trace of a failing teacher-journey run: the page error came 15 ms after the test's own `goto('/3dviewer')`, which followed a client-side click into a video. `go()` waited for `networkidle`, but that is satisfied at once when a client-side route change has only just started and has not yet sent its requests. A throwaway spec that clicked into a video and did a full navigation after 0, 10, 25, 50, 100 and 300 ms (20 times each) gave 7 page errors in WebKit with the old `go()` and 0 in 120 navigations with the new one. A user navigating in Safari sees nothing: the cancelled request belongs to the page being left.

**Fix.** `go()` in `tests/e2e/helpers.mjs` now also waits until the page has had no request in flight for 250 ms (new `quiet()`), then navigates. The tolerance for this message in `core-flows.spec.mjs` and its `webkit-api-request-failed` diagnostics are removed, so every console or page error fails the flow in every browser. After the change WebKit passed `teacher-journey` 20 of 20, then 30 of 30, and the whole suite apart from the two focus checks below; Chromium passed 39 of 39. The tests that call `page.goto` directly are not protected; none of them showed the message.

**Found on the way, a real accessibility gap (fixed).** In WebKit a native `<select>` ignores `box-shadow`, so the focus ring the base styles draw with `ring-2` never appeared on the programme selector and the Models body-system and body-part selects: a keyboard user in Safari could not see where focus was. The visual-pass Tab test caught it (24 findings, every WebKit run); a screenshot confirmed it, and a test style showed an outline does draw. `src/index.css` now gives `select:focus-visible` a 2 px blue outline with a 2 px offset, outside any layer so it also beats the `focus:outline-none` class those selects carry. `visual-pass.spec.mjs` passes 11 of 11 in WebKit and in Chromium. Frontend lint, `tsc -b` and the build are clean. Not seen in real Safari.

**Upload-form flake ("Title is required." after the title was typed).** About one run in four before the fix, always in WebKit. After the `go()` fix it did not appear in 80 runs of `teacher-journey` apart from one run in a batch of 24 where the heading did not show within 10 s (no trace kept) and one under deliberate CPU starvation, which was a 60 s test timeout with the upload itself successful (201). Before the fix, probes showed the field and React both held the title just before the click, so the likely link is the same cancelled-request race (it only appeared with the old navigation helper), but that is not proven. Treat as a suspected cause, fixed in the test helper, and watch for a repeat.

**Quiz radio that would not take focus (1 in about 40 WebKit runs).** After the Space key press once left the answer unchecked, the flow now focuses the radio and retries for up to 5 seconds before pressing Space. The first failure with that check was the radio not taking focus at all. Nothing in the quiz page moves focus, the radio element was never replaced in 12 watched runs, and it did not recur in 70 more, so the cause is not found; it looks like test-tool timing, not an app fault.

Remaining: real Safari on a Mac as a manual check (T036), and a repeat run of the upload flow there.

## Analyze and converge pass (T053 re-run) — 8 December 2026

Run after T051 closed, against the current code. Read-only analysis plus an append-only convergence step; no application code and no spec or plan text changed.

**Result:** no constitution conflict (principles I to VIII checked), no requirement without a task or test, no duplicate or contradictory requirements, no unresolved placeholder. The data model gives entity-level relationships only, so the constrained-field checks do not apply. Current counts, run today: backend unit 75 of 75; integration 172 tests, 161 passed, 11 skipped (MinIO only), 0 failed; viewer helpers 35 of 35; model formats 6 of 6; self-contained browser suite 39 of 39 in Chromium (35 of 37 run in WebKit before the select focus fix, 11 of 11 visual-pass after it).

**Findings (four, all appended as Phase 12 in `tasks.md`):**
- **HIGH, partial (T055):** browsing by body system and body part, search, zoom, rotate, pan and "Return to Neutral View" (FR-3 to FR-7, FR-11) are tested only through the API. No browser test clicks the reset control or checks that a gesture moves the camera.
- **MEDIUM, partial (T056):** SC-008 and NFR-17 name Safari; only Playwright's WebKit has been run, and no task tracked a real Safari check.
- **MEDIUM, partial (T057):** three notes describe old behaviour: research.md and data-model.md still say labels are not written into downloaded files (T049 embeds them in GLB), and `docs/Architecture.md` lists 167 integration and 35 browser tests (now 172 and 39).
- **MEDIUM, partial (T058):** two owner questions with no task: whether an administrator should be refused published shared content through the API (FR-ADM-2 gives administrators no content pages, the API lets them read it) and whether the viewer should redraw only on change (it redraws every frame while idle).

Not raised as findings: `restore-test.sh` exits 0 after a failed backup (the missing-backup CloudWatch alarm and the container health check cover it; noted under T039); the editor tooling added this session (`E2E_NGINX`, the `go()` quiet window) is test support, not unrequested product code.

Totals after the append: 58 tasks, 44 checked, 14 open (T004, T022, T030 to T033, T039, T043 to T045, T055 to T058). The totals line under Notes in `tasks.md` still shows 54 tasks; converge does not rewrite existing text, so it should be corrected the next time tasks are edited by hand or by T057.

## Exploring models: browse, search, camera controls and reset view (T055) and note corrections (T057) — 8 December 2026

New `tests/e2e/explore-models.spec.mjs` (3 tests; the Chromium suite is now 42 of 42; the new spec also passes in WebKit and in Firefox under xvfb). Fixtures: four published models of one programme with unique body systems and parts (one is a textured, uneven model with a stored neutral view), and a published video.

- **Browse (FR-3, FR-4):** a student picks a body system and only that system's models remain; the body part list narrows to that system's parts; picking a part narrows further; changing the system keeps a part that still applies; clearing both restores the list.
- **Search (FR-5):** the gallery text search narrows by title and shows "No models match your search" with a way to clear it; the search page finds a model and a video by a shared word, and a model result opens its viewer.
- **Camera (FR-6, FR-7, FR-11):** in the viewer, rotating, zooming in and panning each change the canvas by more than 2% of its pixels, the view is still when untouched (under 0.2%), and each "Return to Neutral View" brings the canvas back within 1% of the starting picture. Camera movement is measured on screenshots of the canvas because the camera is not exposed to the page.

Gap check: none in the product. Two mistakes in the new test were caught while writing it and fixed: the gallery list is empty while it reloads, so "not shown" checks passed at once until they waited for requests to settle, and a locator that matched a hidden element made the search page look broken.

Mutation checks (source restored each time): reset view doing nothing, the body-system filter not sent, the body-part filter not sent, the text search not sent, the search page dropping video results, zoom disabled, pan disabled. Each fails its test. Frontend and e2e lint clean.

Not covered: touch gestures (pinch and two-finger pan), keyboard control of the camera, the neutral view on a model that has none stored (falls back to centring), and body systems or parts typed differently by different teachers (free text, see data-model gaps).

T057: `research.md` and `data-model.md` no longer say labels are missing from downloads (T049 embeds them in GLB), `docs/Architecture.md` lists 172 integration tests (11 need MinIO) and 42 browser tests, and the totals line in `tasks.md` is 58 tasks, 46 checked, 12 open.

## Administrators refused content, and the viewer draws only on change (T058) — 10 December 2026

Owner decisions: (a) administrators are refused learning content through the API; (b) the viewer draws only when something changes. Both are recorded in spec Assumptions (2026-12-10).

- **(a) FR-ADM-2:** `canRead` now returns false for administrators, a `refuseAdmin` guard answers 403 on every content read route (models, videos, resources, quizzes including questions and resume, annotations list, search, asset link and the stored-file routes), and the shared content-access middleware answers 403 to administrators on content paths. New `backend/tests/adminContent.integration.test.js` (4 tests): 17 read routes give 403 to an administrator without leaking the content, teachers and students still read it, administrators keep users, audit log and profile, and the access rule itself refuses them. `contentAccessSemantics` was updated from the old "404 / shared passes" expectation, and `routeGuards` checks the contract lists `refuseAdmin` on those routes. Mutations caught: guard removed from search, `canRead` admin line removed, middleware admin line removed.
- **(b) NFR-6:** `Viewer.tsx` renders only when the camera moved (`controls.update()` result, which stays true while damping settles), the model loaded, the window resized, an explicit camera set, or React state changed. New e2e test in `explore-models.spec.mjs` counts WebGL draw calls: none when idle, some while dragging and while damping coasts, none after settling, a burst after a resize, none after that. It found a real gap while being written: a resize cleared the canvas without redrawing (fixed). Mutations caught: never going idle, ignoring camera movement. Dropping the React-state invalidation is not caught by the explore-models spec alone (other invalidations cover it); the annotation and label specs are the safety net.
- Not changed: the quiz 3D question viewer (`ThreeDQuestion.tsx`) still draws every frame. The T043 GPU re-measurement is still open.

## Viewer benchmark re-run after draw-on-change (T043, T058) — 10 December 2026

`npm run test:perf -- viewer-interaction`, software rendering (SwiftShader), 50 MB synthetic model, 2 s gestures. The benchmark now also counts WebGL draw calls.

| Gesture | Frames/s (page) | Median ms | p95 ms | Draw calls |
|---|---|---|---|---|
| idle | 60.0 | 16.7 | 16.7 | **0** |
| orbit | 17.5 | 50.1 | 66.7 | 1140 |
| zoom | 24.8 | 49.9 | 66.7 | 441 |
| pan | 17.4 | 66.5 | 66.7 | 387 |
| label selection | 45.8 | 16.7 | 66.6 | 36 |

Before T058 idle was as slow as orbit (about 15 fps); now an idle viewer draws nothing and the page runs at 60 fps, so the finding is fixed. Gesture rates are unchanged, as expected, because they are bounded by software rendering of a 50 MB model. T043 stays open for a run on a real GPU and the owner's definition of "smooth".

## S3 driver: ClamAV on S3 uploads and backup/restore against MinIO (T045, partly closed) — 10 December 2026

Rig: MinIO (private bucket, server-wide CORS for the site origin) on a local port, `clamd` 1.5.4 from the Ubuntu package on TCP 3310 and PostgreSQL 16. The official ClamAV signature database host is not reachable from this container, so `clamd` ran with a local signature file that flags the string `EICAR-STANDARD-ANTIVIRUS-TEST-FILE` anywhere in a file; the scan path (`zINSTREAM` over TCP, reply parsing, refusal) is the real one, the signatures are not.

- **ClamAV with S3 storage (FR-CS-3, FR-51, NFR-23):** new `backend/tests/s3.clamav.integration.test.js` (4 tests, added to `test:integration`, skipped without `STORAGE_DRIVER=s3` and `CLAMAV_HOST`). The scanner answers and flags the test string; a clean PDF upload is stored in the bucket and nothing is left in staging; a PDF containing the test string is refused with 400 ("flagged by the virus scanner"), adds no object to the bucket, leaves nothing in staging and creates no database row; with the scanner unreachable and `CLAMAV_REQUIRED=true` the upload is refused with 503 and nothing is stored, and with it off the upload is accepted (the documented fail-open default). Mutation checks caught: scan call removed from `persist`, `CLAMAV_REQUIRED` ignored, infected result ignored.
- **Backup and restore:** `ops/backup/backup.sh` (`BACKUP_ONCE=true`) wrote a 162 KB custom-format dump to `s3://<bucket>/site/backups/` with the AWS CLI pointed at MinIO (`AWS_ENDPOINT_URL`), and `ops/restore-test.sh` downloaded the newest dump, restored it into a throwaway database and printed row counts (users 9, videos 1, others 0), then dropped it ("Restore test passed"). Anonymous access to the backup key returned 403.
- With MinIO and ClamAV up, the three S3 files (`s3.minio`, `s3.clamav`, `uploadStaging`) pass 15 of 15; without them `npm run test:integration` passes 165 and skips 15.

Still open for T045: the bucket CORS JSON, lifecycle rule and IAM policy from `docs/Deployment.md` on real AWS S3 and the official signature database. Not covered: restoring the uploaded assets themselves (the dump covers the database; objects rely on bucket versioning or replication, which MinIO here does not model).

## Video playback with MP4 (T044, MP4 added) — 10 December 2026

`PERF_VIDEO_FORMAT=mp4|mp4-tail npm run test:perf -- video-playback`: the same 20 MB, 60 second, 1280x720 clip encoded as H.264 (this Chromium plays H.264), first visit, three speeds, Range requests allowed or stripped. `mp4` has its index at the front ("fast start"); `mp4-tail` has it at the end, which is how many recorders and editors save MP4. 6 of 6 scenarios pass for each (they report, they do not enforce). The `mp4` run was repeated alone because the `mp4-tail` run clears `test-results`. The first `mp4`/`mp4-tail` pass overlapped other CPU-heavy work, so only the repeat is quoted for `mp4`.

| Network | Range | WebM first frame (earlier) | MP4 fast start | MP4 index at end |
|---|---|---|---|---|
| localhost | allowed | 0.5 s | 0.24 s | 0.50 s |
| localhost | stripped | 0.6 s | 0.58 s | 0.71 s |
| 20 Mbit/s | allowed | 1.0 s | 0.70 s | 0.75 s |
| 20 Mbit/s | stripped | 5.5 s | 5.2 s | **13.5 s** |
| 4 Mbit/s | allowed | 2.4 s | 0.98 s | 1.09 s |
| 4 Mbit/s | stripped | 24.6 s | 23.3 s | **64.1 s** |

Findings: with Range the format hardly matters (about 1 s even at 4 Mbit/s). Without Range an MP4 saved with its index at the end must be downloaded whole before the first frame (64 s at 4 Mbit/s, the full transfer time), where a fast-start MP4 or WebM starts after about a quarter of that. Seeking into the middle at 4 Mbit/s takes about 3.5 s with Range and about 20 s without; one short rebuffer (about 0.1 s) happens at 4 Mbit/s in every format. So Range support through any proxy or CDN in front of the platform matters more than the container; recommend re-encoding uploads with fast start if the server ever transcodes. T044 stays open for the owner's acceptance numbers and the S3 (presigned link) path.

## Real Safari (T056) — not run, runbook written — 10 December 2026

The session runs in a Linux container and no computer is connected to it (`list_computer_folders` returned no folders), so macOS and iOS Safari could not be driven. T056 stays open. `docs/safari_check.md` holds the setup, a 10-row checklist (sign in, gallery selects with keyboard focus, camera controls and reset, labels, video seek and captions, quiz with a 3D question, library, teacher upload and publish, dialogs, light and dark mode) and what to record. Run it on one Mac and one iPhone or iPad, paste the versions, results and console errors into this log, then tick T056.

## `.uasset` decision (T022) — 11 December 2026

Owner decision: keep "export to GLB first"; no conversion. Recorded in spec Assumptions (2026-12-11, reading "where technically feasible" in FR-31, FR-47 and NFR-18 as excluding `.uasset`) and in the `docs/3d_model_tools.md` format table. No code change: the existing tests already pin the behaviour (`uploadRejection.integration.test.js` refuses `level.uasset` with the Unreal/GLB message, `importSources.integration.test.js` refuses `model.uasset`).

## `test:browser` against the Docker Compose app and `test:e2e` (T004 closed) — 11 December 2026

Docker Engine 29.9 was started inside the session (`dockerd`) and `docker compose up -d --build` brought up PostgreSQL, Redis, the backend and the Vite frontend. The image builds needed the session's proxy and CA, which build containers do not get by default: a throwaway compose override outside the repository set `network: host`, the proxy build arguments and the CA bundle (`NODE_EXTRA_CA_CERTS`) for the two `npm install` steps. No repository file changed for this.

- `npm run test:e2e` (self-contained, Chromium): 43 of 43 (10 December run).
- `npm run test:browser` (Playwright + axe against `http://localhost:5173`, 10 tests per browser): Chrome 10 of 10, WebKit 10 of 10, Firefox 10 of 10 headed under `xvfb-run -a --headed`. Headless Firefox fails the viewer test (no WebGL on this GPU-less rig: the model never loads, so the label button is missing), the same cause as in earlier Firefox runs; Edge is not installed here, so the `edge` project did not run (it is Chromium with a different channel).
- Console errors: the tests assert none and pass.
- Two tests were stale against the current app and were fixed, not the app: the teacher dialog test looked up a single `nav` but the footer now adds a "Legal" `nav` (it now selects "Main navigation"), and the quiz test expected a dialog but the attempt is a page with a submit confirmation step (as in the e2e suite). Both now pass in all three browsers.
- Lesson: the compose backend's login rate limiter lives in Redis, so after about one full run, sign-ins fail until it is cleared (`docker compose exec redis redis-cli flushall`) or the window passes. The suite reset it between browsers.
- The Chrome project rewrites `docs/verification/playwright-dashboard-dark.png` and the backend container creates `anatolearn/public/captions/` through the mounted folder; neither was committed.

## `ops/Backup.ps1 -VerifyRestore` for real (T039, still partial) — 11 December 2026

Rig: Docker Engine and Compose from the session, the development stack (PostgreSQL 16, Redis, backend, frontend) with 5 models and 1 video added, and PowerShell 7.5.4 (the official Linux tarball, run from a scratch folder).

- **Run:** `pwsh ops/Backup.ps1 -VerifyRestore` exited 0. It stopped the backend, ran `snapshot.sh backup` in the `operations` container, restarted the backend, ran `snapshot.sh verify`, and printed "Verified isolated restore: database=restore_snapshot_20261211_013941". The snapshot holds `database.dump` (80 KB), `assets.tar.gz` (32 MB, the 40 asset files under `public`), `assets.sha256`, `counts.json` and `SHA256SUMS`; `sha256sum -c SHA256SUMS` passes on the host, all 40 restored asset hashes match, and `restored-counts.json` equals `counts.json` (users 0, models 5, videos 1, quizzes 0, resources 0, attempts 0).
- **Corruption controls (each makes verify exit 1):** flipping three bytes in `database.dump` (`database.dump: FAILED`), flipping one byte in `assets.tar.gz` (`assets.tar.gz: FAILED`), editing `counts.json` (`counts.json: FAILED`), and editing `counts.json` with `SHA256SUMS` regenerated so only the restore comparison can catch it (`counts.json restored-counts.json differ`). Two of my first attempts did not actually change the files and passed, which is why each tamper was checked with `cmp`.
- **Findings:** `verify` cannot be run twice on the same snapshot (the second run stops at `mkdir restored-assets: File exists`), so re-verifying needs the folder removed; snapshot names must match `snapshot-YYYYMMDD-HHMMSS`. Neither affects the backup itself. The earlier finding stands (`restore-test.sh` exits 0 after an earlier failed backup).
- **Not done:** the Alpine `ops/backup` image could not be built (`dl-cdn.alpinelinux.org` is blocked by the session's network policy), so `backup.sh` was exercised only natively against MinIO (T045), not inside its container; no Kubernetes cluster; no real AWS S3, IAM role or lifecycle rule. T039 stays open for those.

## Video playback through S3 presigned links (T044, S3 path) — 11 December 2026

`STORAGE_DRIVER=s3 PERF_VIDEO_FORMAT=mp4 npm run test:perf -- video-playback` with the clip uploaded to a MinIO bucket (local PostgreSQL, MinIO on 127.0.0.1:9100 with CORS for the page origin). The backend answers `/api/assets/link` with a presigned URL and the browser streams the video straight from MinIO (each scenario records the media host: `127.0.0.1:9100` besides the page origin that serves the link request). 6 of 6 scenarios pass.

| Network | Range | First frame, S3 | First frame, local storage (10 Dec) | Seek to middle, S3 |
|---|---|---|---|---|
| localhost | allowed | 0.55 s | 0.24 s | 0.09 s |
| localhost | stripped | 0.57 s | 0.58 s | 0.10 s |
| 20 Mbit/s | allowed | 0.73 s | 0.70 s | 0.09 s |
| 20 Mbit/s | stripped | 5.2 s | 5.2 s | 0.08 s |
| 4 Mbit/s | allowed | 0.99 s | 0.98 s | 3.6 s |
| 4 Mbit/s | stripped | 23.4 s | 23.3 s | 20.2 s |

Findings: the presigned path performs the same as API streaming once a speed limit applies, because the limit, not the server, is the bottleneck; unthrottled it adds about 0.3 s to the first frame (one extra request for the link plus the redirect to another origin). MinIO honours Range (206 responses with Range allowed), so seeking works the same. One rebuffer of about 0.1 s occurs at 4 Mbit/s as in local storage. This is a local S3-compatible server, not AWS S3 or CloudFront, so latency and edge caching are not represented. T044 now waits only for your acceptance numbers and, optionally, a run against the real bucket or CDN.

## Video first-frame limit set to 2 s (T044 closed, T059 opened) — 11 December 2026

Owner decision: the first frame appears within 2 seconds for a 20 MB video on a first visit. `video-playback.spec.mjs` now enforces this by default in every scenario where Range requests reach the server (a proxy that strips Range is measured and reported but not limited, as are rebuffers; `PERF_ENFORCE=1` applies both to all scenarios). Spec NFR-9 states the limit.

- **WebM (default clip):** 5 of 6 pass; **4 Mbit/s with Range fails at 2.35 s** (limit 2 s). Moving the WebM index to the front (`-cues_to_front 1`) does not help the first frame (2.36 s) but cuts seeking from about 3.5 s to 0.4 s. The owner chose to keep the limit strict for every speed and format, so the failure stays visible and is tracked as T059.
- **MP4 (index at the front):** first frame 0.24 to 1.0 s at every speed (see the 10 December table), within the limit; the run under enforcement is recorded below.
- Other formats and the S3 path were measured on 10 and 11 December; with Range allowed they are all within 2 s except WebM at 4 Mbit/s.

## WebM first-frame gap, guidance chosen (T059 closed) — 11 December 2026

Experiments at 4 Mbit/s with Range requests, 20 MB 720p clips, first frame: WebM as ffmpeg writes it 2.35 s; seek index moved to the front (`-cues_to_front 1`) 2.36 s (seeking improves from about 3.5 s to 0.4 s); smaller clusters 2.33 s; half the bitrate (1.5 Mbit/s) 1.97 s; bitrate capped like the MP4 clip (`-maxrate`, `-bufsize`) 1.9 to 2.0 s; VP9 2.19 s with 8 rebuffers; MP4 with its index at the front about 1.0 s. So WebM is the slower container in Chromium here, not a bad encoding.

Owner decision: advise teachers instead of converting on the server. Changes: the video upload form says "MP4 (H.264) starts playing fastest, especially on slow connections" and the file field is described by it (`aria-describedby`; checked in `tests/e2e/teacher-journey.spec.mjs`, which fails without the text); the benchmark limits the first frame to 2 s for MP4 at every speed and for WebM from 20 Mbit/s up, and reports WebM at 4 Mbit/s without a limit; spec NFR-9 says so. Not done: server-side conversion to MP4 (would need ffmpeg in the backend image).

## T060, T061 and T062 — 11 December 2026

**T060, quiz 3D question viewer draws only on change (NFR-6).** `ThreeDQuestion.tsx` now renders only when `controls.update()` reports camera movement (true while damping settles), the marker visibility refresh changed something, the model loaded, the container resized, a pointer, wheel or key event reached the canvas, or React state or props changed. New `tests/e2e/quiz-3d-viewer.spec.mjs` (annotation-matching question on a textured model) counts WebGL draw calls: 0 when idle, some while dragging and while damping coasts, 0 after settling, a burst after a resize and 0 after that, and checks the model is still on screen after the resize. Mutations: drawing every frame (caught), no redraw after a resize (caught by the picture check; the first version of the test missed it), ignoring camera movement (survives: the marker-refresh path also marks the scene dirty when the camera moves, so it is a redundant layer).

**T061, backup scripts.** `ops/snapshot.sh verify` can be run again and again: each run gets its own numbered folder and database (`restored-assets`, `restored-assets-2`, database `..._2`, counts `restored-counts-2.json`), nothing existing is replaced; `BACKUP_DIR` and `ASSET_DIR` override the container paths (defaults unchanged). `ops/restore-test.sh` now refuses a newest dump older than twice `BACKUP_INTERVAL_HOURS` (or `MAX_BACKUP_AGE_HOURS`) with "Newest backup ... is N hours old", which closes the finding that it reported success after a failed backup. New `backend/tests/backupScripts.integration.test.js` (3 tests, in `test:integration`; needs `psql`, `pg_dump` and a role that can create databases, else skipped) runs the real scripts against the test database with a stand-in `aws`: backup and three verifications, four kinds of tampering (dump, assets archive, counts, counts with regenerated hashes), fresh and stale dumps, the interval override and "no backups". Mutations all caught: age check removed, re-run numbering removed, count comparison removed, hash check removed. For the test database role, `ALTER ROLE anatolearn CREATEDB` was needed locally.

**T062, Kubernetes manifests.** New `ops/validate-k8s.sh` builds `k8s/base` and every overlay with kustomize 5.4.3 and checks them with kubeconform 0.6.7 (strict) against Kubernetes 1.28 and 1.31 (also 1.29 and 1.30 by hand): 23 of 23 resources valid in the base and in the production overlay, none skipped, no manifest changes needed. Tools are downloaded at pinned versions and verified against the published SHA-256 sums. New `kubernetes` job in `.github/workflows/ci.yml`. Controls: an invalid value, an unknown field and a wrong checksum each make the script exit 1; the first version of the script reported "0 resources found" with exit 0 because kubeconform ignores files without a `.yaml` extension, so it now uses a `.yaml` temp file and treats zero resources as a failure. `docs/Deployment.md` already said the manifests "pass the CI schema check" although no such check existed; it is true now.
