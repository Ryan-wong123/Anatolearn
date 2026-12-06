# Performance benchmarks

Two benchmarks back the spec's performance criteria (`specs/001-anatolearn-platform/spec.md`, SC-006 and SC-007). Both report; neither is part of CI. Record results in `docs/testing_log.md`.

## Model load time (SC-006): `npm run test:perf`

Starts its own backend and Vite server (ports 5056 and 5175, own temp teaching-file directory), generates a synthetic GLB, signs in as a student and measures the time from opening `/3dviewer/<id>` until the "Loading model..." notice is gone, a canvas exists and two frames have painted. It measures a first visit and then a repeat visit in the same browser profile, and writes `test-results/performance/model-load.json`.

Needs `DATABASE_URL` (migrated PostgreSQL) and a Chromium (`E2E_CHROMIUM_PATH` to use an installed one). Settings: `PERF_MODEL_MB` (default 50), `PERF_NETWORK_MBPS` and `PERF_LATENCY_MS` (throttle through Chromium; default none, so localhost), `PERF_MAX_MS` (default 1000), `PERF_ENFORCE=1` (fail when the first visit exceeds the target).

Caveats: the browser may render in software (no GPU), which adds to the measured time; the generated model is synthetic geometry, not a real anatomy model; the network the target applies to is not yet defined.

## Student journey load (SC-007): `npm run test:load`

N concurrent students sign in, list models, videos and quizzes, a share of them fetch the model or the video, then read their attempts. Dependency-free (Node 22 `fetch`); writes `test-results/performance/student-journey.json` with latency percentiles, failures and their reasons per step.

1. Seed data on the target: `DATABASE_URL=... PUBLIC_DIR=<backend teaching-file dir> node tests/performance/load/seed.mjs --users 1000` (accounts `loadtest-<n>@example.test`, one 50 MB model, one 20 MB video; local storage only). Remove it afterwards with `--cleanup`.
2. Run: `BASE_URL=https://staging.example USERS=1000 RAMP_SECONDS=30 npm run test:load`. Settings: `HEAVY_SHARE` (default 0.5), `ASSET_SPLIT` (default 0.5), `THINK_MS`, `ORIGIN`.

Run the load generator on a different machine from the target, and use a deployment shaped like production (several API pods, managed database), or the numbers describe the test rig, not the platform. The target backend needs `DISABLE_RATE_LIMIT=true` for a single-source run; never set that in production.
