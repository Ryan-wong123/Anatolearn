# Data Model: AnatoLearn Anatomy Education Platform

Maps the spec's key entities to the PostgreSQL tables created by `anatolearn/backend/sql/001-026` (27 files, two share 023; checked 2026-12-06, reconciled 2026-12-07 by reading the migrations). Column-level detail stays in [`docs/database_schema.md`](../../docs/database_schema.md); this file records entities, relationships, rules from the spec and the state changes that matter. Where a rule is only intended, it is marked *spec*; where it is visible in the migrations it is marked *schema*.

## Entities

| Spec entity | Table(s) | Key relationships (schema) | Notes |
|---|---|---|---|
| User | `users`, `auth_sessions`, `passkeys`, `webauthn_challenges` | `users.program_id` → `programs`; sessions, passkeys, challenges → `users` (cascade) | Role enum `user_role` includes `student`, `teacher`, `admin` (migration 015). MFA and lockout columns added by 011/018/019/022 |
| Programme | `programs` | referenced by users, models, videos, quizzes, resources, announcements (`ON DELETE SET NULL`, announcements cascade) | PT, OT, Radiography, Nursing seeded; new programmes are rows, not code (NFR-22) |
| Body system / body part | columns on `models`, `videos`, `question_bank`/`quiz_questions` | — | Classification is attribute-based, not a separate table (*schema*); extending needs only new values (NFR-20) |
| Model | `models` | owner `owner_id` → `users` (set null); `downloads.model_id` → `models` (cascade); annotations reference models | Holds file path/size (the original, kept for downloads), an optional compressed delivery copy for viewing (`delivery_path`, `delivery_size`, `delivery_format`; NULL when none), format, `is_published` and `is_downloadable` flags (both default false), programme assignment, neutral view and thumbnail |
| Label (annotation) | `annotations` | `model_id` → `models`; `videos.annotation_id` → `annotations` (set null) | Position/region stored with the model (FR-37/38); one optional linked video through `videos.annotation_id` |
| Video | `videos` | `annotation_id` → `annotations`; `owner_id` → `users`; captions via migration 010; progress via 016 | Optional English WebVTT caption path (FR-35a) |
| Learning material / link | `resources` | `program_id` → `programs`; `owner_id` → `users` | File or URL; per-programme assignment (FR-49b/c) |
| Question bank | `question_bank` | `owner_id` → `users` | Body-system category; reusable across quizzes (FR-42a/42b) |
| Question | `quiz_questions` | `quiz_id` → `quizzes` (cascade) | MCQ, open-ended and 3D question types (migrations 023/024) |
| Quiz | `quizzes`, `quiz_sessions` | `program_id` → `programs`; `owner_id` → `users`; `quiz_sessions` → `quizzes`, `users` (cascade) | Timer, publication state, draft autosave (025) |
| Attempt | `quiz_attempts`, `quiz_attempt_answers` | attempts → `quizzes` (cascade), `student_id` → `users`; answers → attempts and questions (cascade) | Retained independently of session cleanup (Architecture.md section 14) |
| Audit event | `audit_log` | `actor_id` → `users` (set null) | Account and security actions (FR-ADM-1) |
| Download record | `downloads` | `model_id` → `models`, `downloaded_by` → `users` | Supports FR-19/FR-20 accounting |
| Supporting | `favorites`, `user_activity`, `announcements`, `cache_versions` | → `users` / `programs` | Not in the spec's entity list: convenience features (favourites, dashboard activity, announcements) and cache invalidation counters |

## Validation and integrity rules

- *schema*: deleting a quiz cascades to its questions, sessions and attempts; deleting a model cascades to download records; deleting an owner leaves content with `owner_id` null rather than deleting it.
- *spec* (NFR-25): removing or unpublishing a model, label or video must leave linked labels, videos and quizzes consistent. The foreign keys use `SET NULL` for labels' video links, which satisfies "no dangling link"; whether the UI explains the cleared link is unverified.
- *spec* (FR-AC-2, NFR-16): reads of models, videos, resources and quizzes are filtered by publication state, programme and the per-model download flag; these checks live in `access.js` and `middleware/contentAccess.js` (read), not in the database.
- *spec*: only administrators change roles; public registration never writes `admin` (FR-ADM-2). Enforced in `auth` and `users` services (read); the role enum itself allows `admin`.

## State transitions

- **Content** (model, video, resource, quiz): draft → published → unpublished (reversible); students see only published and assigned/shared content; teachers preview drafts (FR-34, FR-44).
- **Model `is_downloadable` flag** (`Model.is_downloadable`): false by default → on/off by the owning teacher (FR-46). Download endpoints re-check the flag on every request.
- **Quiz session / attempt**: started → (resumed after refresh) → submitted or expired; expiry is closed by the hourly maintenance job and the ten-second grace rule (Architecture.md section 14).
- **Auth session**: created at login → idle timeout (staff 120 min, students 480 min) or 24 h absolute lifetime → closed; closed sessions are deleted after 30 days.

## Gaps against the spec

- There is no dedicated table for body systems or body parts; consistency depends on free-text/enum values in several tables. Acceptable for NFR-20/21 today, but a typo-tolerant taxonomy would help search (FR-5). Recorded for planning, not changed.
- Label/metadata embedding in downloaded files (FR-48) needs no schema support: labels are read from `annotations` when a GLB is downloaded and written into its `extras.anatolearn` (T049). Other formats keep their labels out of the file, so the limit depends on the file format.
