# Scheduled reminders

Reminders use node-cron as a wake-up timer and PostgreSQL as the durable source of truth. The server checks every five seconds, processing bounded batches without overlapping its own runs. Pending jobs, lease ownership, attempts, backoff and delivery status survive restarts. Database claims use SKIP LOCKED; a lease token fences late workers.

## Scheduling and consent

Editors and owners can preview and schedule reminders for an event in their wedding. Supply scheduledAt or offsetMinutes; omitted times default to seven days, one day and two hours before the event. Only future times before the event are created. Offsets already in the past are omitted. Schedules are stored as absolute instants; changing an event does not automatically recompute existing schedules.

The preview shows the template, current eligible count and whether the provider is simulated. Fanout records an outcome for each assigned guest. Guests without consent or with a declined event RSVP are skipped. Dispatch checks consent, current assignment, RSVP, event time, cancellation and the creator's current editor/owner permission again. Changing a phone clears prior consent through the guest API.

The wedding transaction lock stays held during a bounded provider request, so normal consent, assignment and membership changes cannot race past that dispatch check. No phone is decrypted for an ineligible guest. Application logs never contain recipient phones, names, message text, provider response bodies or credentials.

## Providers and lineage

MockProvider is the default. It sends no external request and stores a deterministic mock message ID. Simulated status must remain clearly labelled in the UI and reports; sent with the mock provider does not mean a WhatsApp message was delivered.

MetaCloudProvider sends an approved template over the fixed HTTPS Graph API host. Configure NOTIFICATION_PROVIDER=meta, META_ACCESS_TOKEN, META_PHONE_NUMBER_ID, META_GRAPH_VERSION, META_APP_SECRET and META_VERIFY_TOKEN. The template must be approved for the configured name/language and have four body parameters: guest name, event name, localized event time and venue. Template name, version and language are stored with the reminder so later configuration changes do not silently change its lineage.

Requests have a ten-second timeout, reject redirects, bound response size and sanitize errors. Retryable network, HTTP 429 and server failures use exponential backoff starting at 30 seconds, with at most five attempts. Permanent failures and exhausted or incompatible leases go to dead-letter state. A worker crash after the provider accepted a message but before the database commit can cause a duplicate on retry; external delivery is at least once, not exactly once. Mock sends are deterministically idempotent. Review dead letters before scheduling a replacement.

Twilio and email fallback are optional in the supplied plan and are not enabled. No unofficial WhatsApp Web automation is used.

## API and delivery tracking

- GET /api/weddings/{weddingId}/events/{eventId}/reminder-preview
- GET/POST /api/weddings/{weddingId}/reminders
- DELETE /api/weddings/{weddingId}/reminders/{id}
- GET /api/weddings/{weddingId}/reminders/{id}/deliveries

Lists use bounded pagination and status filters. Scheduling and cancellation have a stricter per-user limit. Audit entries record creation and cancellation without personal message content. Completion describes queue processing, while delivery records separately show sent, delivered, read, skipped or dead-letter outcomes.

## Meta webhooks

Configure /api/webhooks/meta over HTTPS. The GET subscription challenge checks the configured verification token. POST verifies X-Hub-Signature-256 using HMAC-SHA256 over the exact request bytes, before JSON parsing. Webhooks are enabled only when an app secret is configured.

Only the configured phone-number ID and known outgoing message IDs can update delivery records. Event hashes make duplicate callbacks idempotent. Delivered/read status cannot regress when sent or failure callbacks arrive later. The database retains status, event time and internal notification ID, not webhook phone numbers or the full payload. Inbound messages and unrelated phone numbers are ignored.

References: [Meta messages API](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api), [Meta webhook verification](https://developers.secure.facebook.com/docs/graph-api/webhooks/getting-started), [node-cron](https://nodecron.com).
