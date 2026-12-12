# Security model

## Assets and trust boundaries

Protected assets include passwords and session proofs, guest phones and consent, wedding membership, private conversations, finance/receipt records and generated reports. The browser, HTTP/socket payloads, CSV cells, file names and webhook bodies are untrusted. The Vercel middleware proof, API keys and database identities belong to server-side secret stores. Metrics access grants aggregate operator visibility across weddings.

| Threat                             | Implemented controls                                                                                                                                 | Practical limits                                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Credential guessing or theft       | Argon2id, strength rules, generic failures, account lockout/delay, request limits, verified email, short access lifetime                             | Strong passwords and secure provider accounts remain necessary                                    |
| Refresh theft and CSRF             | Hashed rotating refresh/CSRF proofs, family reuse revocation, live-family access checks, Secure HttpOnly Strict refresh cookie, matching CSRF header | XSS can act within a live browser session; CSP and safe text rendering reduce that risk           |
| Tenant access or stale roles       | Live membership checks, service transaction lock/recheck, composite foreign keys, IDOR/role tests, last-owner invariant                              | The database service identity can access tenant rows; PostgreSQL RLS is not enabled               |
| SQL injection or invalid data      | Bound values, fixed identifier allowlists, strict shared schemas, relational constraints                                                             | Parameterization does not replace access checks                                                   |
| XSS and malicious CSV/files        | React text escaping, no raw chat HTML, CSP, CSV formula protection, attachment download disposition, size/type/magic checks                          | Uploaded files are not malware-scanned; recipients should use ordinary file safety controls       |
| Proxy/IP spoofing                  | One Render proxy hop, timing-safe private proof for Vercel client-IP override, middleware overwrites forged headers                                  | In-memory limits apply to one API instance                                                        |
| Phone or report disclosure         | AES-256-GCM, random nonces, tenant HMAC lookup, separate derived report keys, requester-bound expiring downloads, no-store responses                 | Authorized members can export data; backup/key access is highly privileged                        |
| Unwanted reminder sends            | Explicit consent evidence, reset on phone change, dispatch-time consent/assignment/role checks, approved Meta templates                              | Crash-after-send can duplicate an accepted message                                                |
| Forged/replayed delivery callbacks | Raw-body HMAC signature validation, size/time limits, idempotent event hash, monotonic delivery states                                               | Provider delivery is external; mock status never proves real delivery                             |
| Queue or availability failures     | Durable jobs, leases/fencing, database statement/idle-transaction timeouts, bounded retries/dead letters, health/readiness, private metrics/alerts   | Operator alert routing and backups must be configured and tested                                  |
| Supply-chain or release change     | Lockfile, pinned action/image references, audit, CodeQL, Gitleaks, Trivy, SBOM/provenance, reviewed release/deployment gates                         | Required reviews, signed main and production reviewer settings must actually be enabled in GitHub |

## Data and credentials

Application logs contain fixed event/error codes, registered routes, request IDs and timing/status metadata. Headers, bodies, tokens, cookies, phone numbers, emails and secrets are excluded or redacted. Provider errors never log response bodies. Do not add raw exception serialization to production handlers.

Phone encryption and report storage/signing use independent master secrets and context-specific keys. Preserve encryption keys with encrypted backups: losing them makes existing ciphertext unrecoverable. JWT rotation invalidates existing access tokens and verification proofs. Revoke refresh families separately after a credential compromise. Report-secret rotation invalidates links and retained outputs; regenerate reports. Proxy-proof rotation must coordinate Vercel and Render. See [runbook](runbook.md) for an ordered rotation procedure.

Passwords and tokens are never sent in chat or committed source. Real provider credentials and migration/admin URLs belong only in the appropriate encrypted secret store. The API must not run with the managed database owner. Test credentials are synthetic and isolated; tests refuse production or non-test databases.

The API uses TLS for production HTTP, SMTP and deployment database connections. Keep provider-managed HTTPS and database access controls enabled. Restrict Render database external access to the deployment/backup operator's needs and use the internal app connection where available.

## Release boundary and known limits

The code includes mock WhatsApp by default; production Meta activation requires intentional configuration and a consenting test recipient. Payment entries record spending, without processing card transactions. Retained reports expire after 24 hours; audit and other planning data follow the wedding's lifecycle. Define a retention policy before collecting real guest data.

No penetration-test certification, full manual assistive-technology audit, tested live-provider delivery or production load capacity is claimed. Automated negative tests, dependency/image scans and browser audits provide evidence for their tested scope. Report vulnerabilities privately using [SECURITY.md](../SECURITY.md).
