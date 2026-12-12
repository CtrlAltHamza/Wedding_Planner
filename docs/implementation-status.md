# Implementation status

Source of requirements: `wedding-planner-plan-and-prompt.md`, with the user-approved Node 24 override in `docs/adr/0001-runtime.md`.

- **Step 1 verified:** Workspaces, configuration, policy documentation, environment examples, lockfile, smoke tests, lint, formatting, typechecks, builds and zero-vulnerability npm audit. Initial verified commit: `5dcef963fb311fc1e3a28ceae8cb347d972aa71f`.
- **Step 2 verified:** Non-root, digest-pinned images; PostgreSQL 16; separate application and migration roles; automatic Compose startup and health checks. Initial verified commit: `8bacc1dd59c942d112c7fa2e96a8e5128b517c71`.
- **Step 3 verified:** Node 24 CI, CodeQL, Gitleaks, npm audit, Trivy and Dependabot. Both API and web runtime images passed the high/critical vulnerability gates. Runs 48876668808 and 48876680059 passed; generated lockfile, types and image digests were committed at `0a1057ee04762256520d84243ea0b738a80f0853`.
- **Step 4 verified:** All 13 tests passed against PostgreSQL 16, including cross-wedding integrity, runtime privileges, concurrent payments, encryption, and safe idempotent seeding. Migration rollback/reapply/idempotence and native Argon2 in the Alpine runtime also passed. Run 48880221768 produced verified commit `452be03425019c7f30676befe9e18b013b95b5ca`. Final CI and all security jobs passed in runs 48880861993 and 48880861869.
- **Step 5 verified:** All 20 tests, lint, formatting, typechecks, builds, zero-vulnerability dependency audit, full Compose startup, readiness checks and native Argon2 validation passed in run 48884668823. Verified output: `7bacdec91eb4c46dfcaa1f263df5baf2b5772e8b`. Final CI and all security jobs passed in runs 48886130901 and 48886131033.
- **Step 6 verified:** Authentication, durable verification email, lockouts, rotating sessions and CSRF checks passed 44 tests plus the three foundation checks. Backend services reached 98.75% line and 97.93% branch coverage. Migration round trip, lint, formatting, typechecks, builds, zero-vulnerability npm audit and full Docker startup/readiness passed in run 48890904444. Verified generated output: `d55acceefd456065e2261a36d5a4e1b741588cad`. Final CI and all security checks passed in runs 48891918486 and 48891918367. See `docs/authentication.md`.
- **Step 7 verified:** All 51 tests and full Docker validation passed in run 48891599022; authorization service coverage is 100%. Membership is checked per request; mutations recheck roles under a wedding lock. Cross-wedding reads and writes are denied, and simultaneous self-demotion/removal preserves at least one owner. Verified output: `91e3e2dfa2b528706c7e848e5c1151298d3a22f6`.
- **Step 8 verified:** All 70 tests, the 80% service coverage gate, lint, formatting, typechecks, builds, zero-vulnerability npm audit, migration round trip and full Docker startup passed in run 48981292512. Core service line coverage is 100%; overall service line coverage is 99.46%. Verified head: `c3e1289d89e0806460a43365f2deaab93cf2823b`. Includes scoped CRUD, consent, event guest lists, invitations, pagination/search/sorting, audit logs and live Zod-generated OpenAPI.
- **Step 9 verified:** All 82 tests, lint, formatting, typechecks, builds, zero-vulnerability npm audit, migration round trip and full Docker startup passed in run 48982263499. Finance service line coverage is 99.33%; overall service line coverage is 99.42%. Verified output: `a797ed9914e026abf674cb77eee887aa68edb97e`. Includes integer expenses, separate payments, category budgets, exact aggregates, atomic/formula-safe CSV, and private type/size-checked receipt attachments. See `docs/expenses.md`.
- **Step 10 verified:** All 91 tests, lint, formatting, typechecks, builds, dependency audit and full Docker startup passed in run 48983250074. Overall service line coverage is 99.46%. Includes authenticated Socket.IO event rooms, current recipient access checks, immediate revocation, shared user rate limits, plain-text normalization, idempotent persistence, typing and microsecond-safe cursor history. See `docs/chat.md`.
- **Step 11 verified:** All 101 tests, lint, formatting, typechecks, builds, dependency audit, migration round trip and full Docker startup passed in run 48984750294. Reminder service line coverage is 95.8%; overall service line coverage is 98.78%. Includes durable consent-checked jobs, mock and Meta adapters, template lineage, retries/dead letters, cancellation, and signed/idempotent delivery webhooks. No external WhatsApp messages were sent during validation. See `docs/reminders.md`.
- **Step 12 verified:** All 109 tests, lint, formatting, typechecks, builds, dependency audit, migration round trip and full Docker startup passed in run 48985900034. Report service line coverage is 99.03%; overall service line coverage is 98.08%. Includes queued budget/guest/event PDF and CSV, embedded Unicode font, encrypted outputs, current requester/membership checks, five-minute signed links, 24-hour retention, and lease recovery. See `docs/reports.md`.
- **Step 13 verified:** All 113 tests, lint, formatting, typechecks, production builds, dependency audit and full Docker startup passed in run 48990430255. Includes React Router, TanStack Query, Tailwind, account verification/login, memory-only access credentials, serialized browser refresh/logout, protected routes, responsive/dark design tokens, error boundaries, toasts and wedding onboarding. Calendar-date serialization is now timezone-independent. Pinned React 18 compatible router and Zod form bindings are locked.
- **Step 14 verified:** All 119 tests, lint, formatting, typechecks, builds, dependency audit and full Docker startup passed in run 48993105892. Includes complete-count dashboard, countdown, budget gauge, RSVP chart, upcoming events/tasks, TanStack planning tables with sorting/filtering/pagination/visibility/CSV, timezone/DST-aware forms, event guest lists, membership/invitations and reduced-motion transitions. PKR accounting precision is independent of locale cash-display defaults.
- **Step 15 verified:** 120 tests, lint, type checks, builds, dependency audit, migration rollback/reapply and full Docker startup passed in run 48994543510. Includes an editable expense grid with arrow keys, inline validation, revision-checked undo, budget/category/timeline charts, payments, private receipt uploads/downloads, category budgets and atomic CSV import/export.
- **Step 16 verified:** 121 tests, lint, type checks, builds, audit and full Docker startup passed in run 48995137411. Event conversations include authenticated Socket.IO, typing indicators, connection state, session unread counts, deduplicated retries, escaped text, and cursor-based older history. The live subscription limit is explicitly shown.
- **Step 17 verified:** 121 tests, lint, type checks, builds, audit and Docker startup passed in run 48995468500. The UI supports reminder offsets/custom local times and DST selection, preview/eligibility, clear mock mode, consent and delivery tracking/cancellation, and private PDF/CSV report job creation/status/download.
- **Step 18 verified:** 121 tests plus both desktop/mobile browser audits passed in run 49019162551. Axe found no WCAG 2.1 AA violations on login and all ten planning screens in both themes. Includes keyboard help/navigation, route focus, pre-render theme initialization, reduced motion and lazy page bundles. Desktop/mobile screenshots were reviewed; automated checks do not replace assistive-technology review.
- **Step 19 in progress:** Full browser journeys and bounded synthetic load are being validated, including a one-paisa chart regression.
- **Steps 20–22 pending:** Vercel frontend/Render backend deployment, observability and final verification remain.

## Review and identity

Draft PR: https://github.com/CtrlAltHamza/Wedding_Planner/pull/1

Work is on `feat/foundation`. Remote commits were verified as attributed to `CtrlAltHamza` with the requested Gmail address. Main contains only initialization documentation.

## Runtime decision

The user approved Node 24 on 2026-12-12; do not request that approval again. It replaces the original plan's unsupported Node 20 runtime. Node 24 support ends 2028-04-30. The old Debian runtime's findings were resolved by moving to the current Alpine-based Node image and removing unused runtime package tools. The web image's BusyBox packages are patched. Do not suppress findings to pass a security gate.

## Database verification

Migrations use `wedding_migrator`; the running API uses `wedding_app`, which cannot create tables or change migration history. Compose runs a separate migration container before starting the API.

CI runs destructive migration round trips only against a dedicated `*_test` database with `NODE_ENV=test`. Synthetic seed tests use that same isolated database. Real guest data is never needed for tests.

## Execution and continuation

Local commands still cannot resolve GitHub/npm, access Docker's engine, or write Git metadata. The connected GitHub API and GitHub Actions provide working commits and validation. Do not repeatedly ask the user to toggle permissions.

The temporary bootstrap workflow is restricted to the maintainer's `feat/foundation` branch. It resolves dependency locks and image digests, formats files, and commits generated output only after checks pass. Remove the temporary write-permission workflow before final review. Docker Hub pulls have bounded retries for observed HTTP 500/504 errors.

Always read the latest remote branch head and Actions status before editing. Generated remote files may be newer than local copies. Never overwrite them with stale local files. Keep the PR in draft until all required checks pass.

No production release, deployment, or `v1.0.0` tag is appropriate until Step 22 passes.
