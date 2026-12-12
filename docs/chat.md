# Event chat

The API exposes Socket.IO 4.x at `/socket.io` on the same HTTP server as REST. Connect with an access JWT in `auth.token`; cookies alone do not authenticate chat. The browser origin must match the configured allowlist. The server does not serve a JavaScript client bundle, compress messages or recover an old connection without authentication.

Connection middleware authenticates once, so each event additionally verifies the live session. Access-token expiry disconnects the socket. Logout or refresh-token reuse disconnects that session's tabs. Membership changes disconnect the affected user's tabs; reconnecting requires fresh room checks. Broadcast recipients are checked again against current session, membership and event access before each emit, including when a membership was changed outside the application.

## Socket contract

All client events require an acknowledgement callback. Responses are `{ ok: true, data }` or `{ ok: false, error: { code, message } }`. Failure responses never echo the payload or JWT.

- `chat:join`: weddingId and eventId. Any member can join an event belonging to that wedding.
- `chat:leave`: the same room identifiers.
- `chat:message`: weddingId, eventId, clientMessageId (UUID) and body. Editor or owner is required, and the socket must have joined the event.
- `chat:typing`: weddingId, eventId and typing (boolean). Broadcasts eventId, userId and typing to other authorized room members.

The server emits `chat:message` with the persisted message DTO (ID, event/wedding IDs, sender ID/name, client message ID, body and createdAt). Rooms are server-derived from validated IDs; clients cannot choose arbitrary room names.

Bodies are plain text, normalized to NFC, stripped of disallowed control characters and trimmed. They must contain 1–4000 characters. HTML-looking text remains text; the frontend must render it using React text nodes and never innerHTML. Transport bodies are capped at 24 KiB.

Message limits are shared by user across tabs: default 30 per minute, configurable using CHAT_MESSAGE_RATE_MAX. Typing is capped at 10 events per 10 seconds; join activity is bounded, and each socket can join at most 20 events. Rate-limit state is bounded in memory and resets on process restart.

## Persistence and history

Messages commit to PostgreSQL before acknowledgement. A repeated clientMessageId for the same sender/event returns the original message and does not rebroadcast or create another audit entry. Reusing an ID for different content is rejected.

`GET /api/weddings/{weddingId}/events/{eventId}/messages` requires a Bearer JWT and current membership. Query with limit (1–100, default 50) and the returned opaque cursor for older messages. Each page is chronological. Cursor comparisons retain PostgreSQL microsecond precision and use ID as a tie-breaker.

Realtime delivery is best effort; clients reconcile from persisted history after a disconnect. Production currently supports one API process with the in-memory Socket.IO adapter. Multiple API replicas need a shared adapter and a shared rate limiter before horizontal scaling.

Implementation references: [middleware](https://socket.io/docs/v4/middlewares/), [rooms](https://socket.io/docs/v4/rooms/), [server options](https://socket.io/docs/v4/server-options/).
