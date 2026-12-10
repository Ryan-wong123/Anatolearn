# Real Safari check (T056, SC-008, NFR-17)

The automated suites cover Chromium, Firefox and Playwright's WebKit build. Playwright's WebKit is not Safari (different media stack, WebGL backend, form-control rendering and, on iOS, a different engine policy), so SC-008 needs a run on the real browser. This page is the runbook; record the outcome in `docs/testing_log.md` under "Real Safari (T056)" and tick T056 only when both devices are done.

## Setup

1. Start the app on a computer the Safari device can reach: `cd anatolearn && npm run dev` (Vite on 5173, API on 5000), or serve the production build through nginx as `E2E_NGINX=1` does. For iOS use the computer's LAN address and set `VITE_API_URL`/the proxy accordingly, or deploy to staging.
2. Create a student, a teacher and a published model with at least one label, a video, a quiz (one multiple-choice, one 3D question) and a library item. `npm run e2e` fixtures in `tests/e2e/helpers.mjs` show the SQL.
3. Safari Settings: leave defaults (cookies allowed, no content blockers). Open Develop > Show JavaScript Console (macOS) or connect the iPhone/iPad to a Mac and use Develop > the device (iOS) to read console errors.

## Checklist (run on macOS Safari and on iOS Safari; note the versions)

| # | Flow | Pass when |
|---|---|---|
| 1 | Sign in as a student, sign out | lands on the dashboard; sign out returns to login |
| 2 | Gallery: choose a body system and a body part, search by title | list narrows and clears; the selects are usable and show a visible focus ring with the keyboard (Tab, then arrow keys) |
| 3 | Open the model: rotate, pinch or scroll to zoom, two-finger or right-button pan, "Return to Neutral View" | the model moves, then returns to the stored view; no blank canvas after resize or rotating the device |
| 4 | Labels: open the label list, select a label, show or hide labels | camera moves to the label, the description shows, markers follow |
| 5 | Video: play, pause, seek to the middle, captions on and off | playback starts, seeking resumes within a few seconds, captions show |
| 6 | Quiz: answer a multiple-choice and a 3D question, submit | score shown; radios reachable by keyboard (macOS: needs "Press Tab to highlight each item" or Option+Tab) |
| 7 | Library: open and download a file | file opens or downloads |
| 8 | Teacher: sign in, upload a model, add a label, publish; the student then sees it | each step completes; the upload form accepts the file |
| 9 | Dialogs: open and close a dialog (e.g. delete confirm) with the keyboard | focus moves into the dialog, Escape closes it, focus returns to the button |
| 10 | Light and dark mode (system setting) | pages stay readable; no clipped text at 375 px |

## Record

For each row: macOS Safari version / iOS version, pass or fail, console errors (copy the text), and a screenshot for any failure. Known Safari differences to look for: `box-shadow` on native selects (fixed with an outline in `src/index.css`), cancelled fetches reported as "access control checks" errors on navigation (handled in the e2e helper, but a real user would see a console error: report it), WebGL context loss on iOS when a tab is backgrounded, and `video` autoplay restrictions.
