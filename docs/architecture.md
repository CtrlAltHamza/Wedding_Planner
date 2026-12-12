# Architecture

Wedding Planner is an npm-workspace monorepo: apps/web is the React 18/Vite SPA, apps/api is the Express/Socket.IO server, and packages/shared owns strict Zod input schemas and shared types. Node 24 and PostgreSQL 16 are the approved runtimes. Version-pinned dependencies, a committed lockfile, digest-pinned container bases and an integrity-checked report font make builds reproducible.

## Deployment and request flow

The production frontend runs on Vercel and the backend and PostgreSQL run on Render. Vercel serves static assets and forwards normal /api requests through middleware that replaces proxy trust headers. Refresh/CSRF cookies stay on the frontend origin. The API accepts the client-IP override only when its private shared proof matches; direct Render requests use the platform's one trusted proxy hop. Chat and authenticated binary transfers use the Render origin directly with an in-memory access token. See [deployment](deployment.md) for the protected pipeline and configuration.

The browser uses React Router, TanStack Query, React Hook Form and shared schemas. Session epochs, Web Locks and BroadcastChannel coordinate refresh/logout across tabs. Only the theme preference persists in localStorage. Every server request and socket operation checks current authentication and wedding membership; UI visibility is not an authorization boundary.

 ```mermaid
flowchart TD
  Browser["Browser SPA"] -->|"JSON and authentication"| Frontend["Vercel"]
  Frontend -->|"Verified proxy headers"| API["Render API and Socket.IO"]
  Browser -->|"Bearer chat and files"| API
  API --> Database["Render PostgreSQL"]
  API --> Workers["Leased workers"]
  Workers --> Database
  Workers --> Providers["SMTP and Meta"]
```

## Database and authorization

UUID keys, explicit foreign-key deletion rules, enum/amount checks, unique constraints, indexes and updated_at triggers protect relational integrity. Money uses integer minor units. PostgreSQL DATE values remain calendar strings. Events store an absolute timestamp and an IANA display zone; the UI resolves ambiguous daylight-saving local times explicitly.

Each wedding has owner, editor and viewer memberships. Read operations require membership; editors plan; owners manage access and delete a wedding. Services take a wedding transaction lock and recheck current roles before changing records. This also serializes consent, assignment and membership changes against dispatch. Composite foreign keys reject cross-wedding references. The final owner cannot be removed or demoted.

The API connects as wedding_app, without schema creation or migration-history access. A separate wedding_migrator identity owns versioned DDL and runs only in local migration containers or the approved deployment job. The managed database owner is needed only for initial role setup. Every successful domain mutation records an audit entry in the same transaction.

## Durable work and real-time traffic

PostgreSQL persists email outbox, reminders, per-recipient notification logs and report jobs. node-cron and timers wake workers; SKIP LOCKED claims, expiring leases and fencing tokens coordinate processing and retries. Bounded batches and attempt limits prevent runaway work. Provider acceptance followed by a crash can duplicate a send; operators must account for this at-least-once behavior.

Socket.IO authenticates the handshake, validates room access and rechecks current roles on every event and delivery. Expiring/revoked sessions and removed members disconnect. Client message IDs deduplicate retries, and a stable cursor reconciles stored history with live messages. Unread counts describe the current connected browser session.

The default WhatsApp adapter is mock. Real Meta calls require an approved template, explicit credentials and consent. Provider, template name/version/language and delivery transitions preserve lineage. Signature-verified webhooks are idempotent and cannot move a completed delivery backwards.

Report workers snapshot authorized wedding data, render bounded PDF/CSV outputs, encrypt them with a context-specific AES-GCM key, and retain them for 24 hours. Downloads require a fresh signed link, the original requester and current membership. The container embeds the verified font; report generation uses text rather than HTML.

## Operations and limits

Private Prometheus metrics summarize request latency, statuses, queue state and notification outcomes. Grafana and alert configuration is provided separately; deployment does not automatically create a monitoring subscription. Flags in PostgreSQL change chart presentation with owner access and audit history. See [monitoring](monitoring.md).

The intended initial topology is one API instance. Its HTTP/socket limiters and room subscriptions are in memory; horizontal scaling requires a shared limiter and Socket.IO adapter before increasing replicas. Database leases already coordinate background claims, but do not make the rest of the server automatically distributed. The three-user CI load smoke test is a regression check, not a capacity guarantee.
