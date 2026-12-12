# Wedding Planner Web App: Implementation Plan and Build Prompt

## Part 1: Implementation Plan

### 1.1 Product scope

The app lets a user (the planner, often a couple or a family organizer) do the following:

1. Create weddings and sub-events (mehndi, barat, walima, reception, and so on), each with a date, time, venue, and guest list.
2. Keep a group chat per event so invited collaborators can coordinate.
3. Track expenses per event by category (food, hall, decor, photography, transport, and so on), with budgets, payments, and receipts.
4. Send reminders to every invited guest on WhatsApp, scheduled before the event.
5. View dashboards with charts (budget vs. spent, expenses by category, RSVP status), tables, and exportable reports (CSV and PDF).
6. Manage tasks and a vendor directory, and share access with other members by role.

### 1.2 Architecture

```
React (Vite) SPA  ──HTTPS──▶  Express API (Node 20, TypeScript)
   Chart.js / Recharts            │
   Framer Motion                  ├── Auth (JWT access + refresh, bcrypt/argon2)
   TanStack Query                 ├── RBAC middleware (owner/editor/viewer)
                                  ├── Zod validation, Helmet, CORS, rate limits
                                  ├── Socket.IO (event chat, live updates)
                                  ├── Scheduler (node-cron / BullMQ + Redis)
                                  └── Notification service
                                        ├── WhatsApp provider adapter
                                        └── Email fallback (optional)
                                  │
                                  ▼
                          PostgreSQL 16 (migrations via node-pg-migrate)
```

Recommended repository layout:

```
wedding-planner/
  apps/api/        Express + TypeScript backend
  apps/web/        React + Vite frontend
  packages/shared/ Shared Zod schemas and types
  infra/           docker-compose, Dockerfiles, Nginx config
  .github/workflows/ CI, CD, security scan, release
  docs/            Architecture, ADRs, API docs
```

### 1.3 Database design (PostgreSQL)

Core tables: `users`, `weddings`, `wedding_members` (role per wedding), `events`, `guests` (name, phone in E.164, RSVP status), `event_guests`, `expenses` (amount in minor units, currency, category, vendor, status), `expense_payments`, `budgets`, `vendors`, `tasks`, `messages` (per event room), `reminders` (scheduled_at, status), `notification_logs` (provider message ID, delivery status), `audit_logs`, `refresh_tokens`.

Security and integrity practices:
- UUID primary keys, `created_at` and `updated_at` on every table.
- Foreign keys with explicit `ON DELETE` rules, and CHECK constraints for enums and amounts.
- Money stored as integers (minor units) to avoid floating-point errors.
- Row-level access enforced in the service layer by wedding membership. Optionally add Postgres RLS as defense in depth.
- Parameterized queries only (no string concatenation). Least-privilege DB user for the app.
- Encryption of phone numbers at rest (AES-256-GCM with a key from the environment or a secret manager).

### 1.4 Security checklist

- Passwords hashed with argon2id. Account lockout and progressive delays after failed logins.
- Short-lived JWT access tokens (15 min) and rotating refresh tokens stored hashed, with reuse detection.
- HTTP-only, Secure, SameSite=Strict cookies for refresh tokens. CSRF protection on state-changing routes.
- Helmet with a strict CSP, CORS allow-list, HSTS, and no `X-Powered-By`.
- Zod validation on every input, file upload type and size checks, and output encoding in the UI (React escapes by default; avoid `dangerouslySetInnerHTML`).
- Rate limiting (express-rate-limit, and stricter limits on auth and the notification endpoints).
- RBAC on every route (owner, editor, viewer) and object-level checks so users cannot access other weddings by guessing IDs (IDOR protection).
- Secrets only in environment variables or GitHub Encrypted Secrets. `.env` is git-ignored.
- Audit log for sensitive actions (role changes, deletes, sends).
- Dependency scanning (`npm audit`, Dependabot), CodeQL, Gitleaks secret scanning, and a container image scan (Trivy).
- Structured logging with redaction of tokens, phone numbers, and passwords.

### 1.5 WhatsApp reminders: free-first options

Realistic options, with the cost and risk of each:

| Option | Cost | Notes |
|---|---|---|
| Meta WhatsApp Cloud API (developer test number) | Free to start | Test number can message up to 5 pre-registered recipients. Recipients must opt in. Template messages are needed for outreach. Production use needs a verified business and has per-conversation fees after a monthly free tier. |
| Twilio WhatsApp Sandbox | Free sandbox | Each recipient must join the sandbox by sending a code. Good for development. Production numbers are paid. |
| whatsapp-web.js (unofficial, WhatsApp Web automation) | Free | Works without a business account, but violates WhatsApp's terms and can get the number banned. Not recommended for real users. |
| Mock/log provider | Free | Writes messages to the database and console. Use this for local development and CI so the app runs fully without any account. |

Recommendation: build a `NotificationProvider` interface with three implementations: `MockProvider` (default in development and CI), `MetaCloudProvider` (free test number for early use, and production later), and `TwilioProvider` (alternative). Each guest must opt in, and the app must store consent. The app should never send unsolicited messages.

### 1.6 Frontend

- React 18 with Vite and TypeScript, React Router, TanStack Query for server state, and Zod for forms (React Hook Form).
- UI: Tailwind CSS with a custom theme, and Radix UI or shadcn/ui primitives for accessibility.
- Charts: Recharts (budget vs. actual, category donut, RSVP funnel, spending timeline).
- Tables: TanStack Table with sorting, filtering, pagination, and CSV export.
- "Sheets": an editable spreadsheet-style grid for expenses (keyboard navigation, inline edit, undo).
- Animations: Framer Motion for page transitions, list reordering, and the countdown to the wedding.
- Real-time chat via Socket.IO with typing indicators and unread counts.
- Reports: printable HTML reports and PDF export (Puppeteer or pdfkit on the server, scheduled via the same job system).
- Accessibility: WCAG 2.1 AA targets, keyboard navigation, and reduced-motion support.

### 1.7 Testing strategy

- Unit tests: Vitest (frontend and shared), Jest or Vitest (backend services).
- API tests: Supertest against a test Postgres container, covering auth, RBAC, and IDOR cases.
- Security tests: negative tests for every protected route, rate-limit tests, and SQL injection and XSS payload tests.
- E2E tests: Playwright for signup, create wedding, add expense, chat, and send reminder (mock provider).
- Coverage gate of 80% on backend services.

### 1.8 DevOps, GitHub Actions, and MLOps-style practices

Pipelines:
- `ci.yml`: install, lint (ESLint), typecheck (tsc), unit and integration tests with a Postgres service container, build, and coverage upload.
- `security.yml`: CodeQL, `npm audit`, Gitleaks, Trivy image scan, and Dependabot config.
- `e2e.yml`: Playwright run against a docker-compose stack.
- `docker.yml`: build and push images to GitHub Container Registry, tagged by commit SHA and semver, with SBOM and provenance attestations.
- `deploy.yml`: deploy on tags to the chosen host (for example Render, Railway, or a VPS over SSH), with environment protection rules and manual approval for production.
- `release.yml`: semantic versioning via Conventional Commits, changelog generation, and GitHub Releases.
- Branch protection on `main`: required reviews, passing checks, and signed commits.

MLOps-style practices, adapted to this app:
- Versioned database migrations and reproducible builds (lockfiles, pinned base images).
- Experiment-style tracking of feature flags (for example, a new reminder template A/B test) with flags stored in the database.
- Model-free monitoring: health and readiness endpoints, Prometheus metrics (request latency, notification success rate, queue depth), and Grafana dashboards.
- Data and model lineage analogue: audit logs and notification logs that record which template version and provider sent each message.
- Drift and quality checks: scheduled jobs that verify reminder delivery status and alert on failure rates.
- Infrastructure as code: docker-compose for local, and Terraform or Render blueprint for hosting (optional).
- Environment parity: dev, staging, and production with separate secrets.

### 1.9 Milestones

1. Foundation: monorepo, tooling, Docker, CI skeleton, and secret scanning.
2. Database and auth: schema, migrations, signup, login, refresh, RBAC.
3. Core domain: weddings, events, guests, tasks, vendors.
4. Expenses and budgets with the sheet grid and charts.
5. Real-time event chat.
6. Notifications and scheduler, with the mock provider first, then Meta Cloud API.
7. Reports and PDF export.
8. Frontend polish: animations, accessibility, responsive layout.
9. Security hardening, E2E tests, and load test.
10. Deployment, monitoring, and documentation.

---

## Part 2: Full Build Prompt (paste into a coding agent)

> You are building a production-grade Wedding Planner web application in a new Git repository. Work in clearly numbered steps. After each step, run the relevant tests and linters, fix any failures, and commit with a Conventional Commit message before moving on. Do not skip security measures. Ask me before choosing anything not specified here.
>
> **Stack (fixed):** Node.js 20 LTS, TypeScript, Express, PostgreSQL 16, node-pg-migrate, Zod, Socket.IO, React 18 with Vite, TanStack Query, TanStack Table, Recharts, Framer Motion, Tailwind CSS, Vitest, Supertest, Playwright, Docker, and GitHub Actions. Monorepo with npm workspaces: `apps/api`, `apps/web`, `packages/shared`, `infra`, `docs`.
>
> **Step 1: Repository foundation.** Create the monorepo, `.gitignore`, `.editorconfig`, `.nvmrc`, ESLint, Prettier, and `tsconfig` base files. Add `README.md`, `LICENSE` (MIT), `SECURITY.md`, and `CONTRIBUTING.md`. Add `.env.example` files with no real secrets. Add Gitleaks configuration. Commit.
>
> **Step 2: Docker and local infrastructure.** Write `infra/docker-compose.yml` with Postgres, the API, and the web app, plus a `Dockerfile` for each app (multi-stage, non-root user, pinned base images, health checks). Commit.
>
> **Step 3: CI and security workflows.** Create `.github/workflows/ci.yml` (lint, typecheck, test with a Postgres service container, build), `security.yml` (CodeQL, npm audit, Gitleaks, Trivy), and `dependabot.yml`. Protect the workflows with least-privilege `permissions:`. Pin actions to commit SHAs. Commit.
>
> **Step 4: Database schema and migrations.** Create migrations for: users, weddings, wedding_members (role: owner | editor | viewer), events, guests (phone in E.164, consent_given_at), event_guests, expenses (amount_minor integer, currency, category), expense_payments, budgets, vendors, tasks, messages, reminders, notification_logs, audit_logs, refresh_tokens. Add foreign keys, CHECK constraints, indexes on every foreign key and common filter, and `updated_at` triggers. Add a seed script for development only. Commit.
>
> **Step 5: Backend security baseline.** Implement Helmet, CORS allow-list, JSON body size limit, rate limiting, request IDs, structured logging (pino) with redaction of passwords, tokens, and phone numbers, and a central error handler that never leaks stack traces in production. Add health (`/healthz`) and readiness (`/readyz`) endpoints. Commit.
>
> **Step 6: Authentication.** Implement signup and login with argon2id password hashing, password strength rules, account lockout after repeated failures, email verification (token stored hashed), 15-minute JWT access tokens, rotating refresh tokens stored hashed with reuse detection, and logout that revokes the refresh token. Refresh tokens go in HTTP-only, Secure, SameSite=Strict cookies. Add CSRF protection on cookie-authenticated routes. Write tests for every failure path. Commit.
>
> **Step 7: Authorization.** Implement an RBAC middleware that loads the user's role in the target wedding for each request. Every wedding-scoped route must check membership and role. Write IDOR tests that confirm a user from wedding A cannot read or modify wedding B. Commit.
>
> **Step 8: Core domain API.** Implement CRUD for weddings, events (date, time, venue, timezone), guests (with consent tracking and RSVP status), member invitations, tasks, and vendors. Validate all input with Zod in `packages/shared`. Add pagination, filtering, and sorting. Write an audit log entry for every create, update, and delete. Add OpenAPI documentation generated from the Zod schemas. Commit.
>
> **Step 9: Expenses and budgets API.** Implement expenses per event and per category (food, hall, decor, photography, transport, attire, other), budgets per category, and payments against expenses. Provide aggregate endpoints for budget vs. actual, spend by category, and spend over time. Use integer minor units and reject any float amounts. Add a CSV import and export endpoint with formula-injection protection (prefix cells starting with `=`, `+`, `-`, `@`). Commit.
>
> **Step 10: Real-time event chat.** Implement a Socket.IO server with JWT authentication on the handshake, per-event rooms, membership checks on join, message length limits, sanitization, typing indicators, and persisted history with cursor pagination. Add rate limiting for messages. Commit.
>
> **Step 11: Notifications and reminders.** Implement a `NotificationProvider` interface with `MockProvider` (default, writes to `notification_logs`), `MetaCloudProvider` (WhatsApp Cloud API, using the free test number first), and `TwilioProvider` (optional). Implement a scheduler (node-cron, with a database-backed job table so jobs survive restarts) that sends reminders to all guests with consent for a given event at the configured times (for example, 7 days, 1 day, and 2 hours before). Only send to guests with `consent_given_at` set. Store the provider message ID and delivery status from webhooks, with signature verification on the webhook endpoint. Add retry with exponential backoff and a dead-letter state. Commit.
>
> **Step 12: Reports.** Implement server-side report generation: a budget report, a guest and RSVP report, and an event summary. Export to PDF (Puppeteer or pdfkit) and CSV. Run generation as a background job and return a signed, expiring download URL. Commit.
>
> **Step 13: Frontend foundation.** Set up Vite, React Router, TanStack Query, Tailwind, the design system (colors, typography, spacing tokens, dark mode), and the authentication flow with protected routes. Store only the access token in memory, never in localStorage. Add error boundaries and a toast system. Commit.
>
> **Step 14: Dashboard and core pages.** Build the dashboard with a countdown timer, budget gauge, RSVP funnel, and an upcoming-events timeline. Build the weddings, events, guests, tasks, and vendors pages with TanStack Table (sorting, filtering, pagination, column visibility, CSV export). Use Framer Motion for page transitions and list animations, and respect `prefers-reduced-motion`. Commit.
>
> **Step 15: Expense sheet and charts.** Build an editable spreadsheet-style expense grid with keyboard navigation, inline editing, validation, and undo. Add charts: budget vs. actual bars, category donut, and spending timeline (Recharts). Commit.
>
> **Step 16: Event chat UI.** Build the per-event chat panel with live messages via Socket.IO, typing indicators, unread counts, and infinite scroll for history. Escape all message content and avoid `dangerouslySetInnerHTML`. Commit.
>
> **Step 17: Reminder and reports UI.** Build the reminder scheduler UI (choose times, preview message, see delivery status per guest) and the reports page (generate, track job, download). Show a clear consent indicator per guest. Commit.
>
> **Step 18: Accessibility and polish.** Run an accessibility audit (axe), fix issues to WCAG 2.1 AA, add keyboard shortcuts, and make the layout responsive for mobile. Commit.
>
> **Step 19: End-to-end and load tests.** Write Playwright tests for signup, create wedding, add event, add expense, view chart, chat message, and schedule reminder (mock provider). Add a k6 script for the login and expense endpoints. Wire E2E into `e2e.yml`. Commit.
>
> **Step 20: Release and deployment workflows.** Add `docker.yml` (build and push to GHCR, tag by SHA and semver, generate SBOM and provenance), `release.yml` (Conventional Commits, changelog, GitHub Release), and `deploy.yml` (deploy on tags with environment protection and manual approval for production). Use only GitHub Encrypted Secrets. Commit.
>
> **Step 21: Observability.** Add Prometheus metrics (HTTP latency, error rate, notification success rate, job queue depth), a Grafana dashboard JSON, and alert rules for high error rate and failed reminders. Add feature flags stored in the database. Commit.
>
> **Step 22: Documentation and final verification.** Write `docs/architecture.md`, `docs/security.md` (threat model and controls), `docs/api.md`, `docs/runbook.md`, and ADRs for key decisions. Run the full test suite, lint, typecheck, `npm audit`, Gitleaks, and the Docker build. Fix everything, then tag `v1.0.0`.
>
> **Repository and push:** After Step 22, push to the GitHub repository I provide (URL and token). Push every step's commit, use a clear branch strategy (`main` protected, feature branches via pull requests), and confirm that all GitHub Actions workflows pass. Report any failing check with the exact log excerpt and fix it.
>
> **Ground rules:** never commit secrets; never log personal data; treat all user input as hostile; use parameterized SQL only; keep each step small and testable; and report at the end of each step what was built, what was tested, and what remains.

---

## Part 3: Notes and next steps

1. WhatsApp costs: Meta's free test number lets you test with up to 5 recipients, and production messaging has per-conversation fees after a free tier. Check current Meta pricing before launch. Twilio's sandbox is free for development.
2. Legal: sending WhatsApp messages to guests requires their consent and, for business messages, approved message templates. The app stores consent for this reason.
3. Hosting: Render, Railway, or Fly.io have free or low-cost tiers suitable for a demo. A VPS is cheaper long-term.
4. GitHub push: when you are ready, send me the repository URL and a fine-grained personal access token with `contents: write` and `workflows: write` scope on that repository only. I'll push each step as a separate commit. Please revoke the token after the push.

Would you like me to start scaffolding the repository (Step 1 onward) now, or first adjust any part of this plan?
