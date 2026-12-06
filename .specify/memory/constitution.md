# AnatoLearn Constitution

## Core Principles

### I. Requirements Are Authoritative, Code Is Evidence
`specs/001-anatolearn-platform/spec.md` (derived from `docs/PRD.md`) states intended behaviour; existing code states current behaviour. When they differ, the difference is reported and recorded in `docs/Architecture.md`, never hidden. Requirements are not edited, and tasks are not checked off, merely to match the code. Requirement IDs (`FR-*`, `NFR-*`) are stable and are never renumbered.

### II. Authenticated, Role-Based Access Everywhere (NON-NEGOTIABLE)
No learning content is reachable without authentication. Roles are student, teacher and administrator; permissions follow the PRD role table. Role and programme come from the authenticated identity (server-verified, mirrored in `AppContext`), never from props, URLs or local state. Role checks happen in JSX conditionals on shared pages and in route guards only for exclusively student-only, teacher-only or administrator-only workflows. Every permission is enforced on the backend; a hidden button is not a control. Students only see published content for their own programme plus published shared content. Downloads require explicit teacher permission per model.

### III. Safe Handling of Uploads and Untrusted Input
Uploaded files are validated by supported format and size before storage; archives are guarded against decompression bombs and path traversal. All request input is validated at the boundary. Secrets never enter source control, logs, fixtures or reports. Security-relevant events are logged. The rules in `.agent/policies/security.md` apply.

### IV. Storage Behind an Abstraction
File access goes through the storage layer, which supports local storage (development) and a private Amazon S3 bucket (production, the confirmed platform), so storage changes need no page-level changes. Pages and components never build file-system or bucket paths. The bucket is never publicly readable; every file delivery is authorised by the access checks of Principle II before any bytes are released, either by the API streaming the file or by the API issuing a presigned link for exactly one object that expires within the configured lifetime (default 120 seconds, longer only for video, never above 3,600 seconds).

### V. Viewer Lifecycle Discipline
Three.js scene, camera, renderer, controls and meshes live in refs, never in React state; `setState` is never called inside the animation loop. Everything is created in an effect and fully disposed on unmount, including listeners and animation frames. Three.js logic stays inside viewer components. Detailed rules live in `docs/coding_guidelines.md`.

### VI. Typed, Layered, Conventional Code
TypeScript compiles without errors and without `any`. Architecture layers, naming, no cross-page imports, no magic strings, Tailwind-first styling and one component per file follow `docs/coding_guidelines.md`. Backend features follow the layered module structure in `docs/Architecture.md`. Prefer the smallest coherent change; avoid speculative abstractions and unrelated refactors.

### VII. Verification Before Completion (NON-NEGOTIABLE)
Work is complete only when it is implemented, verified and documented. Verification means checks actually run, with commands and outcomes recorded in `docs/testing_log.md`; unavailable or skipped checks are stated, never implied to have passed. Lint (`--max-warnings 0` on the backend, no errors on the frontend), `tsc -b`, the production build and the relevant test suites must pass before a change is reported verified. Tests are never weakened or disabled to get green. Affected browser workflows must run without console errors.

### VIII. Accessible, Consistent Interface
The UI follows `docs/design.md`: consistent navigation and layout, readable contrast in light and dark themes (including translucent viewer panels), hover and focus feedback, keyboard-usable interactions, meaningful alt text and error messages, and responsive layouts at mobile, tablet and desktop sizes. Anatomy-education terminology is preserved.

## Additional Constraints

- **Stack**: React + TypeScript, Vite, Tailwind CSS, Three.js (with three-mesh-bvh), React Router; Node.js/Express backend with PostgreSQL, JWT/session authentication with MFA, optional Redis caching; Docker, Kubernetes and AWS deployment with S3 object storage per `docs/Deployment.md`. Adding a dependency or changing the stack needs a documented reason, a licence and security check, and the owner's approval.
- **Browsers**: current Chrome, Edge, Firefox and Safari; desktop is primary, mobile responsive is secondary.
- **Model formats**: `.obj`, `.gltf`/`.glb`, `.usdz`, and `.uasset` where technically feasible.
- **Out of scope for the current phase**: automated Sketchfab migration, advanced mobile optimisation, advanced quiz analytics, real-time teacher collaboration, email password reset (PRD section 12).
- **Confirmed account policies**: teachers self-register; only administrators manage accounts; public registration cannot create administrators.

## Development Workflow

- Follow `AGENTS.md` and the modular policies in `.agent/policies/` (engineering and testing always; security, UI/UX, assets, data, performance and release when their subject applies).
- Use the Spec Kit lifecycle; keep one living spec, plan and task list per feature. Do not create duplicate specifications for existing functionality.
- **After every implementation fix or feature, update `docs/Architecture.md`** with the resulting implementation, source boundaries, data flow and remaining gaps. Also update, when their subject changes: `README.md`, `docs/api_endpoints.md`, `docs/database_schema.md`, `docs/storage_structure.md`, `docs/testing_log.md`, `docs/3d_model_tools.md`, `docs/design.md` and `docs/coding_guidelines.md`. `docs/PRD.md` changes only with the owner's direction.
- Commits are authored by the repository owner with no AI attribution, as `CLAUDE.md` and `AGENTS.md` section 10.1 require. Work on the assigned branch; open a pull request only when asked; never rewrite history others have pulled.
- CI (`.github/workflows`) must pass: lint, tests, build, CodeQL, Trivy and commit hygiene.

## Governance

This constitution supersedes other practices. Amendments are made through `/speckit-constitution`, need the repository owner's approval, increment the version (MAJOR for removed or redefined principles, MINOR for added principles or sections, PATCH for clarifications) and list affected templates and documents. Every change is reviewed against these principles; deviations are justified in the plan's complexity section or recorded as technical debt with an owner-authorised follow-up. `AGENTS.md` governs agent behaviour; `docs/coding_guidelines.md` is the detailed engineering reference.

**Version**: 1.1.1 | **Ratified**: 2026-12-06 | **Last Amended**: 2026-12-06
