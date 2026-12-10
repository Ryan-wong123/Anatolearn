# Contract: HTTP API route inventory

Generated from `anatolearn/backend/src/modules/*/*.routes.js` and `app.js` on 2026-12-06. This is the **observed** route surface with its guard chain; request/response bodies and error codes are documented in [`docs/api_endpoints.md`](../../../docs/api_endpoints.md), which stays the detailed reference. Guard names: `authenticate` (valid session/JWT), `requireTeacher`/`requireAdmin`-style role gates, `manage(<table>)` (caller owns or administers the row), `enforceQuota`, upload middleware (type/size limits).
Routes found in feature modules: **103**.

All routes are same-origin under `/api`, JSON unless noted, and sit behind the global API gate unless listed as public.

## annotations

| Method | Path | Guards |
|---|---|---|
| GET | `/api/models/:id/annotations` | authenticate, refuseAdmin |
| GET | `/api/models/:id/annotations/export` | authenticate, requireTeacher |
| POST | `/api/models/:id/annotations` | authenticate, requireTeacher, manage('models') |
| DELETE | `/api/annotations/:id` | authenticate, requireTeacher, manage('annotation') |
| PUT | `/api/annotations/:id` | authenticate, requireTeacher, manage('annotation') |
| GET | `/api/annotations` | authenticate, requireTeacher |

## announcements

| Method | Path | Guards |
|---|---|---|
| GET | `/api/announcements` | authenticate |
| POST | `/api/announcements` | authenticate, requireTeacher |
| PUT | `/api/announcements/:id` | authenticate, requireTeacher, manage('announcements') |
| DELETE | `/api/announcements/:id` | authenticate, requireTeacher, manage('announcements') |

## assessments

| Method | Path | Guards |
|---|---|---|
| POST | `/api/quiz-sessions/:id/cancel` | authenticate |
| PUT | `/api/quiz-sessions/:id/draft` | authenticate |
| POST | `/api/quizzes/:id/start` | authenticate |
| GET | `/api/quizzes/:id/active` | authenticate, refuseAdmin |
| POST | `/api/quizzes/:id/submit` | authenticate |
| PATCH | `/api/attempt-answers/:id/grade` | authenticate, requireTeacher, manage('answer') |

## auth

| Method | Path | Guards |
|---|---|---|
| POST | `/api/auth/register` | — (public) |
| POST | `/api/auth/login` | — (public) |
| POST | `/api/auth/mfa/verify` | — (public) |
| POST | `/api/auth/mfa/passkey/options` | — (public) |
| POST | `/api/auth/mfa/passkey/verify` | — (public) |
| POST | `/api/auth/logout` | — (public) |

## catalog

| Method | Path | Guards |
|---|---|---|
| PATCH | `/api/:kind/:id/program` | authenticate, requireTeacher, manageByKind() |

## dashboard

| Method | Path | Guards |
|---|---|---|
| GET | `/api/dashboard` | authenticate |
| GET | `/api/students/me/stats` | authenticate, requireStudent |
| GET | `/api/teacher/overview` | authenticate, requireTeacher |

## favorites

| Method | Path | Guards |
|---|---|---|
| GET | `/api/favorites` | authenticate, requireStudent |
| POST | `/api/favorites` | authenticate, requireStudent |
| DELETE | `/api/favorites/:item_type/:item_id` | authenticate, requireStudent |

## models

| Method | Path | Guards |
|---|---|---|
| PATCH | `/api/models/:id/download-permission` | authenticate, requireTeacher, manage('models') |
| GET | `/api/models` | authenticate, refuseAdmin |
| GET | `/api/models/:id` | authenticate, refuseAdmin |
| POST | `/api/models/upload` | authenticate, requireTeacher, enforceQuota, uploadModel.single("model"), cleanupFailedUpload |
| DELETE | `/api/models/:id` | authenticate, requireTeacher, manage('models') |
| PATCH | `/api/models/:id/publish` | authenticate, requireTeacher, manage('models') |
| PATCH | `/api/models/:id/neutral-view` | authenticate, requireTeacher, manage('models') |
| PUT | `/api/models/:id` | authenticate, requireTeacher, manage('models') |
| GET | `/api/models/:id/download` | authenticate, refuseAdmin |
| PATCH | `/api/models/:id/thumbnail` | authenticate, requireTeacher, manage('models') |

## ownership

| Method | Path | Guards |
|---|---|---|
| POST | `/api/:kind/:id/claim` | authenticate, requireTeacher |
| POST | `/api/users/:id/transfer-content` | authenticate, requireAdmin |
| POST | `/api/content/assign-unclaimed` | authenticate, requireAdmin |

## passkeys

| Method | Path | Guards |
|---|---|---|
| GET | `/api/profile/passkeys` | authenticate |
| POST | `/api/profile/passkeys/options` | authenticate |
| POST | `/api/profile/passkeys` | authenticate |
| DELETE | `/api/profile/passkeys/:id` | authenticate |

## profile

| Method | Path | Guards |
|---|---|---|
| GET | `/api/profile` | authenticate |
| PUT | `/api/profile` | authenticate |
| PUT | `/api/profile/password` | authenticate |
| GET | `/api/profile/export` | authenticate |
| DELETE | `/api/profile/sessions` | authenticate |
| POST | `/api/profile/mfa/setup` | authenticate |
| POST | `/api/profile/mfa/enable` | authenticate |
| POST | `/api/profile/mfa/disable` | authenticate |
| POST | `/api/profile/mfa/recovery-codes` | authenticate |
| DELETE | `/api/profile` | authenticate |

## publicCatalog

| Method | Path | Guards |
|---|---|---|
| GET | `/api/health` | — (public) |
| GET | `/api/programs` | — (public) |

## questionBank

| Method | Path | Guards |
|---|---|---|
| GET | `/api/question-bank` | authenticate, requireTeacher |
| POST | `/api/question-bank/from-question/:id` | authenticate, requireTeacher, manage('question') |
| PUT | `/api/question-bank/:id` | authenticate, requireTeacher, manage('bank') |
| DELETE | `/api/question-bank/:id` | authenticate, requireTeacher, manage('bank') |
| POST | `/api/quizzes/:id/bank-questions/:bankId` | authenticate, requireTeacher, manage('quizzes'), manage('bank', 'bankId') |

## questions

| Method | Path | Guards |
|---|---|---|
| POST | `/api/quizzes/:id/questions` | authenticate, requireTeacher, manage('quizzes') |
| PUT | `/api/questions/:id` | authenticate, requireTeacher, manage('question') |
| DELETE | `/api/questions/:id` | authenticate, requireTeacher, manage('question') |

## quizzes

| Method | Path | Guards |
|---|---|---|
| PATCH | `/api/quizzes/:id/timer` | authenticate, requireTeacher, manage('quizzes') |
| GET | `/api/quizzes` | authenticate, refuseAdmin |
| GET | `/api/quizzes/:id/questions` | authenticate, refuseAdmin |
| POST | `/api/quizzes` | authenticate, requireTeacher |
| POST | `/api/quizzes/editor/commit` | authenticate, requireTeacher |
| PUT | `/api/quizzes/:id/editor/commit` | authenticate, requireTeacher, manage('quizzes') |
| PUT | `/api/quizzes/:id` | authenticate, requireTeacher, manage('quizzes') |
| DELETE | `/api/quizzes/:id` | authenticate, requireTeacher, manage('quizzes') |
| PATCH | `/api/quizzes/:id/type` | authenticate, requireTeacher, manage('quizzes') |
| PATCH | `/api/quizzes/:id/publish` | authenticate, requireTeacher, manage('quizzes') |
| GET | `/api/quizzes/:id/attempts` | authenticate, requireTeacher, manage('quizzes') |
| GET | `/api/quizzes/:id/attempts/pending` | authenticate, requireTeacher, manage('quizzes') |
| GET | `/api/students/me/attempts` | authenticate |
| GET | `/api/attempts/:id/answers` | authenticate |
| GET | `/api/attempts/:id` | authenticate |

## resources

| Method | Path | Guards |
|---|---|---|
| GET | `/api/resources` | authenticate, refuseAdmin |
| POST | `/api/resources/upload` | authenticate, requireTeacher, enforceQuota, uploadResource.single("file"), cleanupFailedUpload |
| DELETE | `/api/resources/:id` | authenticate, requireTeacher, manage('resources') |
| PUT | `/api/resources/:id` | authenticate, requireTeacher, manage('resources') |
| PATCH | `/api/resources/:id/publish` | authenticate, requireTeacher, manage('resources') |

## search

| Method | Path | Guards |
|---|---|---|
| GET | `/api/search` | authenticate, refuseAdmin |

## users

| Method | Path | Guards |
|---|---|---|
| GET | `/api/users` | authenticate, requireAdmin |
| POST | `/api/users` | authenticate, requireAdmin |
| PATCH | `/api/users/:id` | authenticate, requireAdmin |
| POST | `/api/users/:id/reset-password` | authenticate, requireAdmin |
| POST | `/api/users/:id/reset-mfa` | authenticate, requireAdmin |
| DELETE | `/api/users/:id` | authenticate, requireAdmin |
| GET | `/api/audit-log` | authenticate, requireAdmin |

## videos

| Method | Path | Guards |
|---|---|---|
| GET | `/api/videos` | authenticate, refuseAdmin |
| GET | `/api/videos/:id` | authenticate, refuseAdmin |
| PUT | `/api/videos/:id/progress` | authenticate |
| POST | `/api/videos/upload` | authenticate, requireTeacher, enforceQuota, uploadVideoAndCaptions, cleanupFailedUpload |
| POST | `/api/videos/:id/captions` | authenticate, requireTeacher, manage('videos'), uploadVideoAndCaptions, cleanupFailedUpload |
| DELETE | `/api/videos/:id/captions` | authenticate, requireTeacher, manage('videos') |
| DELETE | `/api/videos/:id` | authenticate, requireTeacher, manage('videos') |
| PATCH | `/api/videos/:id/publish` | authenticate, requireTeacher, manage('videos') |
| PUT | `/api/videos/:id` | authenticate, requireTeacher, manage('videos') |


## assets

Files are served by the API only to signed-in users who may read the owning model, video or resource (same checks for the link route and the file routes). `GET /api/assets/link?path=` returns `{ url, presigned, expires_at }`: a presigned single-object S3 link for models, videos and captions with the S3 driver, otherwise the API path itself; 400 invalid path, 404 not readable. The file routes stream the file with `Cache-Control: private, no-cache`, ETag and Last-Modified.

| Method | Path | Guards |
|---|---|---|
| GET | `/api/assets/link` | authenticate, refuseAdmin |
| GET | `/models/*` | authenticate, refuseAdmin |
| GET | `/videos/*` | authenticate, refuseAdmin |
| GET | `/resources/*` | authenticate, refuseAdmin |
| GET | `/thumbnails/*` | authenticate, refuseAdmin |
| GET | `/captions/*` | authenticate, refuseAdmin |
