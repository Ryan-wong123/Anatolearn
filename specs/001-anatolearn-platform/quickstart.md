# Quickstart: validating AnatoLearn against the spec

A run-and-check guide. Commands come from `anatolearn/package.json`, `anatolearn/backend/package.json`, `docs/Deployment.md` and the README; nothing here is new code. Record actual results in `docs/testing_log.md`; do not mark a spec item verified from this guide alone.

## Prerequisites

Node 22 and npm, Docker (for PostgreSQL 16 and optional Redis), Chromium for Playwright. Copy the example environment files and set `DATABASE_URL`, `JWT_SECRET` and `FRONTEND_ORIGINS` (names only; never commit values).

## 1. Fast checks (no database)

```sh
cd anatolearn && npm ci && npm run lint && npx tsc -b && npm run build
npm run test:viewer && npm run test:models
cd backend && npm ci && npm run lint && npm test
```

Expected: lint 0 problems, build succeeds, 26 + 2 frontend tests and 54 backend unit tests pass (baseline of 2026-12-06).

## 2. Database-backed checks

```sh
docker compose up -d postgres            # applies backend/sql on an empty volume
cd anatolearn/backend && npm run migrate
npm run test:integration                  # access, ownership, uploads, MFA, passkeys, lockout
npm run test:cache                        # needs Redis
```

Covers: SC-001, SC-002, SC-005 (authentication, role, programme, download rules at the API).

## 3. Browser and accessibility checks

```sh
cd anatolearn && npm run test:browser     # Playwright + axe
npm run test:e2e                          # full stack incl. MFA/passkeys
```

Covers: User Stories 1-6 flows, QG-2, SC-008 (extend to Firefox/WebKit, see plan WP4).

## 4. Manual spec walk-through

1. Signed out: open `/dashboard`, a model file URL and `/api/models` → redirected or refused (SC-001).
2. Student: browse by body system/part, search, open a model, select a label, play its video, reset the view (User Story 2); check for console errors.
3. Student: attempt a download of a non-downloadable model → refused (SC-005).
4. Teacher: upload a model, add a label and link a video, preview, publish; confirm the student sees it (User Story 5, SC-004).
5. Student: take a timed MCQ and a practical quiz; open history (User Story 4).
6. Administrator: change a role; confirm it appears in the audit log; confirm a teacher cannot reach Users (User Story 6).

## 5. Performance checks (not yet implemented; see plan WP1-WP3)

- **SC-006**: with a 50 MB model on a defined reference network, record time to first rendered frame for a first visit and a repeat visit (browser performance panel or a Playwright trace). Pass criterion: 1 s, with the reference network and measurement point agreed with the owner (research R1).
- **SC-007**: run the scripted 1,000-user journey against a staging deployment (Kubernetes overlay); record error rate, p95 latency, database connections and pod count.
- **SC-009**: open and close the viewer 50 times; confirm scene, renderer and listener counts do not grow (heap snapshot or `renderer.info`).

Results of steps 1-4 on any future run belong in `docs/testing_log.md` with the commands and exit status.
