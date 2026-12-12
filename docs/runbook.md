# Operator runbook

## Start and stop locally

Install Node from .nvmrc and run npm ci. Start Docker Desktop's Linux engine. Run node scripts/setup-local.mjs once, then docker compose --env-file .env -f infra/docker-compose.yml up --build --wait. Compose creates and starts the database, migration, API and web services automatically. Open http://localhost:8080. Existing environment files are preserved.

Stop with docker compose --env-file .env -f infra/docker-compose.yml down. Keep the database volume. Avoid down --volumes, database resets and seed/test cleanup on any data you need. Role initialization runs only on a fresh volume; changing a password in an environment file does not rotate an existing database role.

For hot reload, start the db service, run npm run db:migrate and npm run build --workspace @wedding-planner/shared, then use npm run dev:api and npm run dev:web in separate terminals. Local mail/WhatsApp previews are simulated.

## Production rollout

Use [deployment.md](deployment.md). Review resource costs, provision the approved Render services and Vercel project, configure exact origins and independent secrets, and enable GitHub main protection and a required reviewer on production. Confirm real SMTP verification before onboarding users. Create a reviewed release version; CI/security/browser checks and image publication precede approval.

The production job verifies the tag/main ancestry and reviewer rule, bootstraps restricted roles only if the optional owner secret is present, applies forward migrations with wedding_migrator, deploys the SHA-tagged API image and waits for readiness, then deploys the same SHA to Vercel. Remove the database owner bootstrap secret after setup. Disable independent provider auto-deploys.

Check direct /healthz and /readyz, then frontend authentication and cross-origin chat/files on the actual production domain. Confirm cookies have Secure, HttpOnly and Strict attributes as appropriate and the frontend does not expose secrets. Test receipt/report access with the intended account. Real WhatsApp activation is a separate configured provider step; never describe mock sends as deliveries.

## Diagnose incidents

| Symptom                                  | First checks                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| API fails startup                        | Required environment, SMTP production settings, correct image/runtime; inspect only sanitized codes                       |
| Liveness passes, readiness fails         | Database availability, connection limits, app role, migrations, network/TLS                                               |
| Frontend API returns 503                 | Matching proxy secret, middleware configuration and exact Render origin                                                   |
| Login/refresh fails after hosting change | HTTPS frontend origin, first-party /api proxy, cookie scope, CSRF header and WEB_ORIGIN                                   |
| Chat will not connect                    | Public Render HTTPS/WSS origin, exact CORS origin, memory token, live role and session expiry                             |
| File upload/download fails               | Direct API origin, Bearer token, CORS, allowed media type/magic and 5 MiB receipt limit                                   |
| Reminders remain pending                 | Future schedule versus overdue age, worker activity, creator role, event time, guest assignment/RSVP/consent and provider |
| Dead-lettered send                       | Fixed error code and configured template/credentials; verify provider acceptance before retrying                          |
| Report fails                             | Current requester access, event scope, 2000-row/10 MiB limits, font asset and encryption secret                           |
| Metrics cannot scrape                    | Direct API hostname, separate Bearer token, credentials file, HTTPS and collector network                                 |

Use request IDs to correlate safe logs. Do not paste personal records, message bodies, signed links or provider responses into tickets. Refer to [monitoring](monitoring.md) for metrics and alert rules. Dead-letter gauges retain terminal records until an operator resolves or acknowledges the incident; a new successful send does not erase the old outcome. Confirm contact-point delivery; an unconnected alert rule cannot page an operator.

## Backup, restore and rollback

Before collecting real data, enable the approved Render backup/PITR policy and make an encrypted logical backup using a restricted operator identity. Keep backup credentials and phone/report keys in separate access-controlled secret storage. Define recovery objectives, retention and an owner; provider defaults do not establish a tested recovery plan.

Test restoration into a new isolated database, never over production. Verify schema version, row counts, representative decrypted synthetic phone/report values, membership isolation and application health with external sends disabled. Record the backup timestamp, restore duration and checks. Only switch production after review, and preserve the prior database until recovery is confirmed.

For a bad rollout, use Render's previous verified image and Vercel's previous production deployment. Keep schema changes compatible with both versions. Do not automatically run down migrations against production; prefer a reviewed forward repair. The migration down/up check is only for isolated CI databases.

## Secret rotation

Generate independent random values locally and enter them in encrypted provider settings. Do not print them in logs or command history shared with others.

- Database app password: coordinate an operator ALTER ROLE change with the Render app secret and restart; verify readiness. Rotate the migration identity separately in the protected GitHub secret.
- JWT secret: existing access tokens and pending verification proofs tied to the old key stop working. Explicitly revoke refresh families after compromise; otherwise a valid refresh cookie can obtain a token signed with the new key. Request fresh email verification where needed.
- Phone encryption key: decrypt/re-encrypt and recompute tenant phone lookup hashes with the old/new keys under a reviewed maintenance procedure and backup. Replacing only the environment value loses phone access.
- Report signing/storage secret: rotate and regenerate retained reports; old outputs and links become unusable.
- Proxy secret: update Render and Vercel together in a maintenance window, redeploy and verify frontend session requests. A mismatch should fail closed.
- Metrics/provider/SMTP tokens: rotate in the source service and matching server/collector secret stores, then verify a consenting synthetic test and remove the old credential.

## Release and verification evidence

Run npm run check, npm audit --audit-level=moderate, sh scripts/check-workflows.sh, sh scripts/check-monitoring.sh, the CI migration round trips, all browser tests and the bounded load smoke test. Security also runs CodeQL, Gitleaks and Trivy for API, web and migration images. Native shell checks require the Linux CI runner/tooling; do not weaken gates to accommodate a missing local tool.

See [implementation status](implementation-status.md) for actual verified runs. A green code check does not prove that live hosting, billing approval, production reviewer rules, signing, backups or real delivery have been configured.
