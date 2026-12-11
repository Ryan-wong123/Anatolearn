# Feature Specification: AnatoLearn Anatomy Education Platform

**Feature Branch**: `claude/great-ride-4njcck` (spec directory `specs/001-anatolearn-platform`; branch and directory are independent)

**Created**: 2026-12-06

**Status**: Draft — baseline specification derived from `docs/PRD.md`

**Input**: User description: "Turn the PRD into a spec." Source: `docs/PRD.md` (sections 1-13 plus the confirmed account policies of 22 and 23 October 2026).

> **Scope and status.** This is the single authoritative specification for the whole platform (Living Artifacts model). It states *intended* behaviour only. It does not claim any requirement is implemented; known differences between requirements and code are tracked in `docs/Architecture.md` and are to be assessed with `/speckit-analyze` and `/speckit-converge`. Requirement IDs are copied unchanged from the PRD and are stable; new IDs added here use their own prefixes (`FR-AC-*`, `FR-ADM-*`). `docs/PRD.md` remains the product-owner document and is not edited by this spec.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in and reach only what my role allows (Priority: P1)

A student, teacher or administrator signs in with a username and password, sees the sections their role permits, and signs out. Anyone not signed in is sent to the login page and can see no content.

**Why this priority**: Every other capability depends on authenticated, role-based access; it is also the platform's core security promise.

**Independent Test**: Request every page and content URL signed out, then sign in as each role and attempt one allowed and one forbidden action.

**Acceptance Scenarios**:

1. **Given** a signed-out visitor, **When** they open any content page or file URL, **Then** they are redirected to login (pages) or refused (files) and no content is shown.
2. **Given** valid credentials, **When** a student signs in, **Then** they reach the dashboard with all five sections available and no teacher controls.
3. **Given** a signed-in user, **When** they sign out, **Then** their session ends and content is no longer reachable.
4. **Given** a student, **When** they attempt a teacher-only action directly (not through the interface), **Then** the system refuses it.

---

### User Story 2 - Explore an anatomy model and learn from its labels (Priority: P1)

A student finds a 3D model by body system, body part or search, rotates, zooms and pans it, selects a label to read its name and description, sees the part highlighted, watches the linked video, and resets the view.

**Why this priority**: This is the product's primary learning experience and the reason for replacing the previous hosted-viewer workflow.

**Independent Test**: With one published model, label and linked video, a student completes find → inspect → select label → play video → reset.

**Acceptance Scenarios**:

1. **Given** published models in several body systems, **When** a student browses by body system or body part or searches, **Then** matching models, systems, parts and videos are listed.
2. **Given** an open model, **When** the student zooms, rotates or pans, **Then** the model responds smoothly, and **When** they reset, **Then** it returns to its default position.
3. **Given** a model with labels, **When** the student selects a label, **Then** its name and description show, the part is highlighted, and any linked video can be played.
4. **Given** the student leaves the viewer, **When** they navigate back in, **Then** no stale scene, listener or animation work from the previous visit remains.

---

### User Story 3 - Watch videos and use the library (Priority: P2)

A student browses all animated videos (with captions when the teacher supplied them), and opens learning materials, files and links organised by their programme (PT, OT, Radiography, Nursing).

**Why this priority**: Supports the model-centred learning loop and covers programme-specific content, but a viewer-only release is still useful without it.

**Independent Test**: With a video (with and without captions) and materials for two programmes, a student sees only their programme's materials plus shared content and can play both videos.

**Acceptance Scenarios**:

1. **Given** published videos, **When** a student opens the video section, **Then** all published videos are listed and playable, with captions available through native player controls where supplied.
2. **Given** materials assigned to different programmes, **When** a student opens the library, **Then** they see their programme's published materials and published shared content only; changing a display filter never grants access to another programme.
3. **Given** a model not marked downloadable, **When** a student tries to download it, **Then** the download is refused; **Given** a downloadable model, **Then** it downloads.

---

### User Story 4 - Test myself with quizzes and review my history (Priority: P2)

A student takes a multiple-choice (theory) or open-ended practical quiz, optionally under a timer, sees the score on completion, and reviews earlier attempts.

**Why this priority**: Self-assessment closes the learning loop and is an MVP item, but depends on content existing first.

**Independent Test**: A student completes one timed MCQ quiz and one practical quiz, sees both scores, and finds both in their history.

**Acceptance Scenarios**:

1. **Given** a published quiz, **When** the student starts, answers and submits, **Then** the score is shown and the attempt is recorded.
2. **Given** a quiz with a timer, **When** time runs out, **Then** the attempt is submitted or closed according to the timer rules.
3. **Given** earlier attempts, **When** the student opens their history, **Then** only their own attempts and scores are listed and can be reviewed.
4. **Given** a browser refresh or bookmark on a quiz page, **When** it reloads, **Then** the student returns to that quiz or review rather than the quiz list.

---

### User Story 5 - Teachers publish and manage teaching content (Priority: P1)

A teacher uploads and previews 3D models, places and edits labels on a model, links labels to videos, uploads videos (with optional English captions), uploads materials and links by programme, controls visibility and downloadability, and builds quizzes from a question bank organised by body system with an optional timer.

**Why this priority**: Without teacher-authored content the student experience is empty; it is an MVP item.

**Independent Test**: A teacher uploads a model, adds a label linked to a video, previews it, publishes it, and a student then sees exactly that content.

**Acceptance Scenarios**:

1. **Given** a teacher, **When** they upload a supported model file, **Then** it is validated, stored and previewable before publishing; an unsupported file is rejected with a clear message.
2. **Given** a previewed model, **When** the teacher adds, moves, edits or deletes a label and links it to a video, **Then** the change is stored with that model and appears to students once published.
3. **Given** unpublished content, **When** a student browses, **Then** it is not visible; **When** the teacher publishes it, **Then** it becomes visible.
4. **Given** a teacher building a quiz, **When** they draw questions from the bank by body system and set a timer, **Then** the quiz can be published and attempted.
5. **Given** a teacher, **When** they open results, **Then** they can view all students' quiz results.

---

### User Story 6 - Administrators manage accounts (Priority: P3)

An administrator creates accounts, changes roles, unlocks and resets passwords, and reviews the audit log. Teachers register themselves; public registration can never create an administrator.

**Why this priority**: Needed to operate the platform safely but does not affect learning flows.

**Independent Test**: An administrator changes a user's role and the audit log records it; a teacher cannot reach account management.

**Acceptance Scenarios**:

1. **Given** an administrator, **When** they manage users, **Then** the action succeeds and is audit-logged.
2. **Given** a teacher or student, **When** they try account management, **Then** it is refused.
3. **Given** the public registration form, **When** anyone registers, **Then** they can become a student or (with the invite code) a teacher, never an administrator.

---

### Edge Cases

- Unauthenticated, expired-session or locked-account requests for pages, APIs and files.
- Student requests a draft, another programme's content, or a non-downloadable model by direct URL.
- Upload with unsupported extension or content, oversized file, malicious or oversized archive, duplicate name, or interrupted upload.
- A model whose format cannot embed label metadata is downloaded (labels are preserved only where the format supports it, FR-48).
- Deleting or unpublishing a model, label or video that other content (labels, quizzes) links to must keep the remaining content consistent (NFR-25).
- A label with no linked video; a model with no labels; a video with no captions.
- Timer expiry during a quiz; resuming an in-progress attempt after refresh.
- Very large or slow-loading models; WebGL unavailable or context lost.
- Concurrent students during a teaching session.

## Requirements *(mandatory)*

IDs are the PRD's. Optional or "where technically feasible" wording is preserved from the PRD.

### Functional Requirements — Students (PRD 7.1)

- **FR-1**: The system shall allow students to access all five page sections: Dashboard, 3D Viewer, Animated Videos, Self-Assessment, and Library.
- **FR-2**: The system shall allow students to view 3D anatomy models on the web platform.
- **FR-3**: The system shall allow students to browse 3D anatomy models by body system, such as muscular system, skeletal system, or digestive system.
- **FR-4**: The system shall allow students to browse 3D anatomy models by body part, such as head, mouth, arm, leg, or selected muscle.
- **FR-5**: The system shall allow students to search for models, body systems, body parts, and videos.
- **FR-6**: The system shall allow students to zoom in and zoom out of the 3D model.
- **FR-7**: The system shall allow students to rotate and inspect the 3D model from different angles.
- **FR-8**: The system shall allow students to select and interact with labelled body parts or muscles on the 3D model.
- **FR-9**: The system shall allow students to view the name and description of a selected labelled body part or muscle.
- **FR-10**: The system shall allow students to highlight a selected body part or muscle by interacting with its label.
- **FR-11**: The system shall allow students to reset the 3D model back to its default viewing position.
- **FR-12**: The system shall allow students to watch bite-sized animated videos explaining selected body parts or muscles.
- **FR-13**: The system shall allow students to play the linked video when a body part or label is selected.
- **FR-14**: The system shall allow students to access a separate video section containing all available animated videos.
- **FR-15**: The system shall allow students to attempt self-assessment quizzes, including MCQ (theory) and open-ended practical assessments.
- **FR-16**: The system shall display quiz scores to students after they complete an assessment.
- **FR-17**: The system shall allow students to view previous quiz attempts and quiz history.
- **FR-18**: The system shall track student quiz attempts and scores.
- **FR-19**: The system shall allow students to download supported 3D model files only when download permission is granted.
- **FR-20**: The system shall prevent students from downloading models that are not marked as downloadable by teachers.
- **FR-21**: The system shall retrieve and display labels associated with the relevant 3D model.
- **FR-22**: The system shall retrieve and display videos associated with the relevant body part or label.
- **FR-23**: The system shall allow students to access learning materials including lecture notes, links, and photos.
- **FR-24**: The system shall allow students to browse learning materials organised by programme, such as PT, OT, Radiography, and Nursing.
- **FR-25**: The system shall allow students to access hyperlinks provided by teachers inside the Library page.

### Functional Requirements — Authentication (PRD 7.2)

- **FR-26**: The system shall allow users to log in using a username and password.
- **FR-27**: The system shall allow users to log out of the system.
- **FR-28**: The system shall restrict access to all platform content to authenticated users only.

### Functional Requirements — Teachers (PRD 7.3)

- **FR-29**: The system shall allow teachers to access a teacher interface for managing teaching content.
- **FR-30**: The system shall allow teachers to upload 3D model files.
- **FR-31**: The system shall allow teachers to upload and manage supported 3D model formats including .obj, .gltf, .usdz, and .uasset where technically feasible.
- **FR-32**: The system shall allow teachers to import externally hosted or externally created 3D anatomy models into the platform.
- **FR-33**: The system shall validate uploaded 3D model files against supported file formats before storage.
- **FR-34**: The system shall allow teachers to preview uploaded 3D models before publishing them to students.
- **FR-35**: The system shall allow teachers to upload bite-sized animated videos.
- **FR-35a**: The system shall allow teachers to provide optional English WebVTT captions for videos and allow learners to view those captions using native playback controls.
- **FR-36**: The system shall allow teachers to create, edit, and delete body-part labels.
- **FR-37**: The system shall allow teachers to define and modify the position of labels on the 3D model.
- **FR-38**: The system shall store label positioning data associated with individual 3D models.
- **FR-39**: The system shall allow teachers to edit names and descriptions associated with body-part labels.
- **FR-40**: The system shall allow teachers to link a label or body part to a specific video.
- **FR-41**: The system shall store metadata for models, labels, videos, and quizzes.
- **FR-42**: The system shall allow teachers to create, edit, and delete self-assessment quiz questions for both MCQ (theory) and open-ended practical assessment types.
- **FR-42a**: The system shall support a question bank from which quiz questions can be drawn for assessments.
- **FR-42b**: The system shall allow teachers to organise quiz questions by body system category, such as respiratory system, cardiovascular system, and musculoskeletal system.
- **FR-42c**: The system shall allow teachers to configure a timer for quiz assessments.
- **FR-43**: The system shall allow teachers to organise models, videos, labels, and quizzes by body system or body part.
- **FR-44**: The system shall allow teachers to manage which content is visible to students.
- **FR-45**: The system shall allow teachers to upload and manage downloadable model resources.
- **FR-46**: The system shall allow teachers to enable or disable downloadable access for individual models.
- **FR-47**: The system shall support downloading model files in formats such as .obj, .gltf, .usdz, and .uasset where technically feasible.
- **FR-48**: The system shall preserve associated labels and metadata when downloadable model formats support embedded metadata.
- **FR-49**: The system shall allow teachers to store uploaded teaching content.
- **FR-49a**: The system shall allow teachers to upload and manage materials including lecture notes, links, and photos.
- **FR-49b**: The system shall allow teachers to organise learning materials by programme, such as PT, OT, Radiography, and Nursing.
- **FR-49c**: The system shall support programme-specific content variation, allowing different programmes to have access to different sets of learning materials.
- **FR-49d**: The system shall allow teachers to add, edit, and delete hyperlinks inside the Library page.
- **FR-50**: The system shall store uploaded teaching content in Amazon S3 (the confirmed cloud platform) through the storage abstraction, keeping local storage available for development.
- **FR-51**: The system shall abstract file storage access so uploaded teaching content can be stored in local storage or Amazon S3 without changing page-level application logic.

### Functional Requirements — Sketchfab Migration (PRD 7.4)

- **FR-SM-1**: The system shall support importing 3D model files previously hosted on Sketchfab into the platform.
- **FR-SM-2**: The system shall allow teachers to annotate directly on 3D models within the platform.

### Functional Requirements — Cloud and Storage (PRD 7.5)

- **FR-CS-1**: The system shall support cloud-based object storage (Amazon S3) for uploaded teaching content.
- **FR-CS-2**: The system shall be designed so stored teaching content can be migrated from local storage to Amazon S3 (confirmed 6 December 2026).

**Owner decision, 2026-12-06:** cloud storage is **in scope** and the confirmed platform is **Amazon S3**. The PRD was amended the same day to match (see its "Confirmed performance and storage targets" section); FR-CS-3 and FR-CS-4 add the private-bucket and access-check rules.

- **FR-CS-3**: Uploaded teaching content (models, videos, captions, materials, thumbnails) MUST be storable in a private Amazon S3 bucket selected by configuration, with local storage remaining available for development.
- **FR-CS-4**: With S3 storage, every file delivery MUST be authorised by the authentication, role, programme, publication and download-permission checks before any bytes are released, either by streaming through the platform or by a presigned link for one object that expires within a configured lifetime (default 120 seconds; longer for video; never above 3,600 seconds); the bucket MUST NOT be publicly readable, and downloads of model files MUST be checked and recorded on every request (NFR-13, NFR-16).

### Functional Requirements — Accounts and Administration (added from confirmed policies, 22-23 October 2026)

- **FR-AC-1**: Teachers MUST be able to self-register without an invitation or approval gate beyond the teacher invite code.
- **FR-AC-2**: Students MUST only access published content assigned to their account programme and published shared content; changing a display filter MUST NOT grant access to another programme. Teachers retain content management and draft preview access.
- **FR-ADM-1**: Account management (users, account creation, role changes, unlocking, password resets and the audit log) MUST be restricted to administrators.
- **FR-ADM-2**: Administrators MUST have no learning-content pages, and public registration MUST NOT be able to create administrators.

### Non-Functional Requirements — Usability (PRD 8.1)

- **NFR-1**: The system shall provide a user-friendly interface suitable for students and teachers with minimal training.
- **NFR-2**: The system shall maintain consistent navigation and layout across all pages.
- **NFR-3**: The system shall provide clear visual feedback when users interact with labels, quizzes, videos, or 3D models.
- **NFR-4**: The system shall display meaningful error messages for failed uploads, downloads, or invalid actions.
- **NFR-5**: The system shall support responsive viewing on standard desktop sizes.

### Non-Functional Requirements — Performance (PRD 8.2)

- **NFR-6**: The system shall provide smooth zooming, rotating, and interaction with 3D models under normal usage conditions.
- **NFR-7**: The system shall load and show a standard-sized 3D model (source file up to 50 MB) within 1 second on a first visit, measured on a reference setup of a GPU-equipped lab or campus PC on a wired or Wi-Fi connection of at least 500 Mbit/s with at most 20 ms round-trip time to the storage region or content edge. The 1-second target applies to the delivery copy of the model; the original file stays available for download.
- **NFR-8**: The system shall support concurrent access by about 1,000 student users during teaching sessions, of whom about half are loading a model or video at the same moment.
- **NFR-9**: The system shall provide responsive playback for animated educational videos: for a 20 MB video on a first visit the first frame appears within 2 seconds at 4 Mbit/s and faster, when Range requests reach the server (owner decision, 2026-12-11; checked by `anatolearn/tests/performance/video-playback.spec.mjs`). The limit is checked for MP4 at every speed and for WebM at 20 Mbit/s and faster: in Chromium WebM takes about 2.0 to 2.35 s at 4 Mbit/s whatever its encoding (index position, bitrate, rate cap), so the upload form advises MP4 (H.264) for slow connections (T059). Rebuffering and the no-Range case are measured and reported but have no limit.
- **NFR-9a**: Video playback shall expose any teacher-supplied caption track through native player controls.
- **NFR-29**: Text and interactive controls shall maintain readable contrast in light and dark themes, including on translucent viewer panels.
- **NFR-10**: The system shall be designed to minimise 3D model loading latency through appropriate database structure and storage optimisation.

### Non-Functional Requirements — Security and Access Control (PRD 8.3)

- **NFR-11**: The system shall implement role-based access control for administrator, teacher and student accounts.
- **NFR-12**: The system shall prevent students from creating, editing, deleting, or publishing teacher-managed content.
- **NFR-13**: The system shall restrict all teaching content, 3D models, and associated materials to authenticated platform users only. Content shall not be shareable or accessible outside the platform.
- **NFR-14**: The system shall validate uploaded files to ensure only supported file formats are accepted.
- **NFR-15**: The system shall protect stored teaching content and metadata from unauthorised modification.
- **NFR-16**: The system shall restrict downloadable resources based on teacher permissions.

### Non-Functional Requirements — Compatibility (PRD 8.4)

- **NFR-17**: The system shall be accessible through common modern web browsers including Chrome, Edge, Firefox, and Safari.
- **NFR-18**: The system shall support standard 3D model formats including .obj, .gltf, .usdz, and .uasset where technically feasible.
- **NFR-19**: The system shall support importing externally created 3D anatomy models.

### Non-Functional Requirements — Scalability and Maintainability (PRD 8.5)

- **NFR-20**: The system shall allow additional models, labels, videos, quizzes, and body systems to be added without major redesign.
- **NFR-21**: The system shall organise teaching content and metadata in a structured manner for future expansion.
- **NFR-22**: The system shall allow additional programmes to be added without requiring major structural redesign.
- **NFR-23**: The system shall separate storage logic from application logic so storage can be local or Amazon S3.
- **NFR-24**: The system shall support Amazon S3 object storage (confirmed 6 December 2026; replaces "TBC: Stella or equivalent").

### Non-Functional Requirements — Data Integrity and Reliability (PRD 8.6)

- **NFR-25**: The system shall preserve consistency between models, labels, linked videos, and quizzes.
- **NFR-26**: The system shall reliably retrieve associated labels and metadata when loading 3D models.
- **NFR-27**: The system shall maintain uploaded teaching content without unintended data loss during normal operation.
- **NFR-28**: The system shall support backup or recovery of uploaded teaching content where technically feasible.

### Quality gates carried over from PRD section 13

- **QG-1**: Features MUST work for the roles and programmes they apply to, within each role's permissions; the programme selector MUST update visible programme text in addition to FR-24 and FR-49b/c.
- **QG-2**: Interactive elements MUST give hover and focus feedback and be keyboard-usable where applicable; images MUST have alt text.
- **QG-3**: Affected layouts MUST be checked at mobile, tablet and desktop sizes per `docs/design.md`; advanced mobile optimisation stays out of scope.
- **QG-4**: Viewer entry and exit MUST leave no scene, subscription or animation work behind; label rendering, selection, description and linked-video behaviour MUST be checked for both authenticated roles.
- **QG-5**: A feature is reported verified only when TypeScript compiles, affected browser workflows show no console errors, and actual evidence is recorded in `docs/testing_log.md`.

### Key Entities

- **User**: account with username, role (student, teacher, administrator), programme, sign-in security state (MFA, lockout) and session.
- **Programme**: PT, OT, Radiography or Nursing; extensible without redesign (NFR-22).
- **Body system / body part**: classification used to browse and organise models, videos, labels and questions.
- **Model**: uploaded 3D file with format, metadata, publication state, downloadable flag and programme assignment; owns its labels.
- **Label (annotation)**: named, described position or region on a model; optionally linked to one video.
- **Video**: teaching video with metadata, publication state and optional English WebVTT captions.
- **Learning material / link**: lecture notes, photos, files and hyperlinks organised by programme.
- **Question and question bank**: MCQ or open-ended practical question, categorised by body system, reusable across quizzes.
- **Quiz**: ordered set of questions with optional timer and publication state.
- **Attempt**: a student's answers, score and time for one quiz; teachers see all attempts, students their own.
- **Audit event**: record of security- and account-relevant actions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of content pages, content APIs and stored files refuse or redirect signed-out requests (FR-28, NFR-13).
- **SC-002**: For every teacher-only action, a student request is refused 100% of the time, including direct requests that bypass the interface (NFR-11, NFR-12).
- **SC-003**: A student can go from login to viewing a selected label's description and playing its linked video in under 2 minutes on first use without training (NFR-1).
- **SC-004**: A teacher can upload a model, place a label, link a video and publish it in a single session without editing code (PRD 1).
- **SC-005**: A student never sees unpublished content or another programme's content, and a non-downloadable model is never delivered as a download, and no role can obtain the original file through the download endpoint unless the teacher enabled it (FR-20, FR-AC-2, NFR-16; the viewer's streaming copy is a separate, readable path, see Assumptions).
- **SC-006**: On a student's first visit (nothing cached), a standard-sized model (source up to 50 MB) is loaded and shown within 1 second, measured on a reference setup of a GPU-equipped lab or campus PC on a wired or Wi-Fi connection of at least 500 Mbit/s with at most 20 ms round-trip time to the storage region or content edge; the target applies to the delivery copy and the original stays downloadable (NFR-7, NFR-10).
- **SC-007**: The platform supports about 1,000 concurrent student users during teaching sessions, of whom about half are loading a model or video at the same moment, without noticeable degradation (NFR-8).
- **SC-008**: Every documented core flow (User Stories 1-6) works in current Chrome, Edge, Firefox and Safari with no console errors (NFR-17, QG-5).
- **SC-009**: Moving viewer pages in and out repeatedly leaves no growth in scenes, listeners or running animation loops (QG-4, NFR-6).
- **SC-010**: Uploaded teaching content survives normal operation and a backup restore without loss (NFR-27, NFR-28).

## Assumptions

- Owner clarification, 2026-12-06: "standard size" means a model file up to 50 MB and the target load time is 1 second; the platform must account for about 1,000 concurrent students. Owner clarification, 2026-12-06 (second): the 1-second target applies to a first visit, and half of the 1,000 students are assumed to be loading a model or video at once. Owner decision, 2026-12-06 (third): "normal network conditions" means a reference setup of a GPU-equipped lab or campus PC on a wired or Wi-Fi connection of at least 500 Mbit/s with at most 20 ms round-trip time to the storage region or content edge; the 1-second target applies to the delivery copy (about 10 MB or less expected) while the 50 MB original stays downloadable. Earlier note, now resolved: the 1-second target for 50 MB implies roughly 400 Mbit/s of throughput, so the plan must decide whether it is measured from the server, a CDN edge or a cached copy.
- Users are allied-health students (PT, OT, Radiography, Nursing), teachers and a small number of administrators, using a modern desktop browser; mobile is basic-responsive only.
- Prototype fixtures in PRD section 10 are demo data; API-backed content does not have to match them.
- Owner decision, 2026-12-06: large files are delivered to browsers through presigned S3 links issued after the access checks (see `plan.md`, "Decision: S3 delivery path"); a link copied within its lifetime works until it expires, an accepted limited exception to "not accessible outside the platform" in NFR-13.
- Owner decision, 2026-12-06: file storage uses Amazon S3 (FR-50, FR-51, FR-CS-1 to FR-CS-4, NFR-23, NFR-24 are in scope for this phase and the "TBC" platform is confirmed). An S3 driver already exists; what remains is verification and the delivery-path performance work in `plan.md`.
- Owner request, 2026-12-07 (T049): FR-48 is met by embedding the labels in a downloaded GLB (`extras.anatolearn`); formats that cannot hold them without rewriting their data (glTF with separate files, OBJ, USDZ) are sent as uploaded and their labels leave through the JSON/CSV export (`docs/3d_model_tools.md`).
- Clarification, 2026-12-07 (checked against the code, T052): the download permission (FR-19, FR-20, FR-46, NFR-16) governs the download endpoint, which returns the original file and records the download. Viewing a model in the 3D viewer streams the same readable model (or its compressed delivery copy) to any user who may read it, because the browser needs the file to draw it; a student who can open the viewer can therefore technically fetch the viewing file, and "not downloadable" means no supported download, not that the bytes cannot be read. Preventing that would need server-side rendering and is out of scope.
- Clarification, 2026-12-10 (owner decision, T058, replaces the 2026-12-07 note on administrators): administrators (FR-ADM-1, FR-ADM-2) have no learning-content pages and are also refused learning content through the API. Every content read route (models, videos, library resources, quizzes, annotations, search, asset links and stored files, downloads) answers **403** to an administrator, whether the content is shared or programme-assigned. Administrators keep account management, the audit log and their own profile. Writes stay teacher-only.
- Out of scope this phase: automated Sketchfab migration, advanced quiz analytics, real-time teacher collaboration, email password reset.
- `.uasset` support is "where technically feasible"; limits are recorded in `docs/3d_model_tools.md`.
- Technology choices (React, Node, PostgreSQL, Three.js, authentication method) are set in the constitution and plan, not here.
- Current implementation gaps against this spec are listed in `docs/Architecture.md` and will be assessed by `/speckit-analyze` before planning.
- Clarification, 2026-12-10 (owner decision, T058, NFR-6): the 3D viewer draws only while something changes: the camera is moving (including while damping settles), the model loads, the window resizes, or page state that feeds the scene changes. An idle viewer draws nothing. The quiz 3D question viewer (`ThreeDQuestion.tsx`) still redraws every frame and is not covered by this decision.
- Clarification, 2026-12-11 (owner decision, T022; FR-31, FR-47, NFR-18): Unreal `.uasset` is judged not technically feasible as an upload format. It is a cooked, engine-version-specific package whose meshes, materials and textures live in separate files, and no reliable server-side converter exists. The platform keeps refusing it with 400 and the message "Export Unreal .uasset files to GLB first"; teachers export GLB from Unreal or Blender. The "where technically feasible" clause in the requirements is read as excluding `.uasset`, so there is also no `.uasset` download. Supported model formats are GLB, glTF with embedded dependencies, OBJ and USDZ.
