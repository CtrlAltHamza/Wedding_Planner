# ADR 0003: PostgreSQL jobs and at-least-once delivery

Status: Accepted implementation of the plan's database-backed scheduler option.

Use PostgreSQL for email outbox, reminder fanout/delivery and report job state. Timers and node-cron wake workers; they do not own the schedule. Row claims use SKIP LOCKED, expiring leases and fencing tokens. Persist attempts, backoff, error codes and terminal states.

This keeps local infrastructure to PostgreSQL and supports crash recovery without Redis. A provider request and the database acknowledgement cannot commit atomically, so crash-after-acceptance can duplicate delivery. Preserve provider/template lineage and inspect acceptance before manual retry. Webhook processing is signed, idempotent and monotonic.

The API currently has one replica because socket subscriptions and request limits are in memory. Durable database claims do not remove that deployment constraint.
