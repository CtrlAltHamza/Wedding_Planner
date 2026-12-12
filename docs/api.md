# API

The API uses JSON at `/api`. Read the live OpenAPI 3.1 document at `/api/openapi.json`; input definitions are generated directly from the shared Zod schemas. Authentication is documented in [authentication.md](authentication.md).

Use `Authorization: Bearer <access token>` for planning routes. Access tokens belong in frontend memory. Cookie credentials alone never authorize domain changes. Every wedding route checks current membership, and the service rechecks it while holding a wedding transaction lock. A nonmember receives 404; a member with insufficient rights receives 403. All successful creates, updates, deletes, guest assignments and invitation actions write an audit record in the same transaction.

## Weddings and roles

- `GET /weddings` lists the caller's weddings. `POST /weddings` creates a wedding with an owner membership.
- `GET /weddings/{weddingId}` reads details; `PATCH` requires editor or owner; `DELETE` requires owner and removes the wedding's dependent records.
- `GET /weddings/{weddingId}/access` returns the current role.
- `GET /weddings/{weddingId}/members` lists member profiles without credentials.
- `PATCH /weddings/{weddingId}/members/{userId}` changes a role. `DELETE` removes membership. Both require owner; neither can remove or demote the last owner, including under overlapping requests.

Wedding input includes name, weddingDate (ISO date), timezone (IANA zone), currency (three uppercase letters), and totalBudgetMinor (nonnegative integer). Defaults are Asia/Karachi, PKR and zero. Currency cannot change after expenses exist.

## Events, guests, tasks and vendors

Each collection supports `GET` and `POST` at `/weddings/{weddingId}/{collection}`, plus `GET`, `PATCH` and `DELETE` at `/{id}`. Any member may read; editors and owners may write. PATCH requires at least one recognized field. Unknown fields and invalid referenced IDs are rejected.

Events require name and startsAt. They support type, endsAt, timezone, venue and address. Timestamps require an explicit UTC offset; the API stores the instant separately from its display zone. End-before-start checks also run against merged partial updates. An event with recorded expenses cannot be deleted until those expenses are handled.

Guests require name and an E.164 phone, with partySize (1–20), rsvpStatus, consent and consentSource. Phones are encrypted at rest and deduplicated using a tenant-specific HMAC. Consent defaults to false. Granting consent requires a nonempty source and records server time; revoking clears that evidence. Changing a phone clears prior consent unless new consent and evidence are submitted together. Ciphertexts and phone hashes never appear in DTOs or logs.

Tasks require title and support eventId, assignedTo (a member's user ID), status and dueAt. Vendors require name and category, and support phone, email and notes. Cross-wedding task associations are rejected by composite foreign keys.

## Event guest lists

- `GET /weddings/{weddingId}/events/{eventId}/guests` lists assigned guests with their event-specific RSVP.
- `PUT /weddings/{weddingId}/events/{eventId}/guests/{guestId}` assigns a wedding guest or changes the event RSVP.
- `DELETE` at the same path unassigns the guest.

Guest and event must belong to the same wedding. Guest-level consent applies regardless of event RSVP.

## Invitations

Owners create invitations with `POST /weddings/{weddingId}/invitations`, supplying email and role (editor or viewer). The response includes a share link once. The owner shares it privately with the intended recipient; invitation creation does not automatically send external email. The token is in a URL fragment, and only its hash is stored. Links expire after seven days.

The recipient signs in with the matching verified email and submits the token to `POST /invitations/accept`. Acceptance is single use and preserves an existing member's role. Owners can list invitations and revoke pending invitations using `DELETE /weddings/{weddingId}/invitations/{id}`. A new link can replace an expired pending invitation.

## Pagination and errors

List responses contain `items`, `total`, `limit` and `offset`. Queries support limit (1–100, default 25), offset (0–100000), search (up to 120 characters), sort and direction (asc or desc). Name and createdAt are common sorts; events also support startsAt, and tasks support dueAt. Status filters apply to guest RSVP, task status and vendor category. Event guest lists filter by event RSVP. Invitations sort only by createdAt. Unsupported filter/sort combinations return 400.

Money inputs use integer minor units, bounded by the PostgreSQL integer range. The API rejects floating amounts. Error responses contain a stable code, safe message and server-generated requestId; no database text, stack, raw input or credentials are included. HTTP 409 denotes uniqueness or business conflicts; 400 denotes invalid fields or references; 429 denotes a rate/account limit.

## Finance, chat, reminders and reports

All paths below are relative to /api/weddings/{weddingId}. Send a Bearer access token and use the wedding's current role.

| Area                  | Routes and behavior                                                                           | Details                                                         |
| --------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Expenses              | /expenses CRUD, /financial-summary, /budgets, /budgets/{category} (PUT /budgets sets a batch) | [Integer amounts, revisions and budgets](expenses.md)           |
| Payments and receipts | /expenses/{id}/payments and /expenses/{id}/receipts                                           | Private binary transfers; receipt upload limit 5 MiB            |
| Finance CSV           | /expenses/import.csv and /expenses/export.csv                                                 | Atomic import; formula-safe exports                             |
| Chat history          | /events/{eventId}/messages                                                                    | Stable cursor pagination; [Socket.IO contract](chat.md)         |
| Reminders             | /events/{eventId}/reminder-preview, /reminders, /reminders/{id}/deliveries                    | [Scheduling, consent, providers and webhooks](reminders.md)     |
| Reports               | POST/GET /reports, GET /reports/{id}, GET /reports/{id}/download                              | [Queued PDF/CSV and signed authenticated downloads](reports.md) |
| Presentation flags    | GET /flags, PUT /flags/expense_charts                                                         | Any member reads; owner sets exactly {enabled:boolean}          |

Example expense input: eventId, description, category and amountMinor: 100025 represent PKR 1,000.25 when the wedding currency is PKR. Supply expectedRevision on an inline update to reject stale changes with 409. Floating money values are invalid.

The live OpenAPI document lists exact collection, preview, batch and download paths and shared input schemas. Socket.IO acknowledgements use their own documented envelope; do not assume REST response shapes for socket events.

## Operational endpoints and hosting

GET /healthz reports process liveness. GET /readyz checks application-role access to the migrated users table and returns 503 on failure. GET /metrics is operator-only, disabled without a separate secret, and uses Prometheus text format rather than the account access token. No operational endpoint exposes configuration values.

Production browser JSON/auth calls use the Vercel /api origin. Chat and binary requests use the configured Render origin with Bearer authorization and credentials omitted. The middleware request proof is server-only and must never be added to browser code. See [deployment](deployment.md).
