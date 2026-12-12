# Authentication

All endpoints use JSON under `/api/auth`. Validation errors return 400; authentication errors return 401; invalid CSRF or unverified accounts return 403; lockout and request limits return 429. Responses include a server-generated request ID. Passwords, email addresses, cookies, tokens and email URLs are excluded from application logs.

| Method | Path                 | Body / requirements                                  | Result                                            |
| ------ | -------------------- | ---------------------------------------------------- | ------------------------------------------------- |
| POST   | /signup              | displayName, email, password                         | 202, generic verification message                 |
| POST   | /resend-verification | email                                                | 202, generic response; one proof per minute       |
| POST   | /verify-email        | token                                                | 200; proof consumed once                          |
| POST   | /login               | email, password                                      | accessToken and public user; refresh/CSRF cookies |
| POST   | /refresh             | empty object; refresh cookie and X-CSRF-Token header | rotated cookies and accessToken                   |
| POST   | /logout              | empty object; matching CSRF when a cookie is present | 204; family revoked, cookies cleared              |
| GET    | /me                  | Authorization: Bearer accessToken                    | public user                                       |

Passwords require 12–128 characters including uppercase, lowercase, a digit and a symbol. Argon2id uses 19 MiB, two iterations, parallelism one. Five failed logins lock the account for 15 minutes, with increasing response delays outside the transaction. Unknown identities receive a dummy password verification and generic failure.

Access JWTs expire after 15 minutes and require HS256, the fixed issuer/audience, subject, session family, issue/expiry times and ID. Refresh credentials are 32 random bytes; only SHA-256 hashes of refresh and CSRF credentials are stored. Sessions have an absolute 30-day expiry. Every refresh consumes its parent and creates a child in one transaction. A family-level transaction lock serializes refresh and logout; reuse revokes the complete family. The access-token guard also checks the live family in PostgreSQL, so logout immediately invalidates existing access tokens.

Production refresh cookies use `__Host-wp_refresh`, HttpOnly, Secure, SameSite=Strict, path / and no Domain. The companion `__Host-wp_csrf` cookie is readable so the frontend can copy it to `X-CSRF-Token`. A CSRF failure does not destroy a legitimate session. Only HTTPS is supported for production authentication.

Verification proofs expire after 24 hours. A context-specific HKDF/HMAC key reconstructs the random-ID-bound proof for the durable email outbox; the proof table stores only its hash. The outbox stores IDs, provider/template version and retry state, with two-minute leases and five attempts. SMTP errors are sanitized and retried with exponential backoff before dead-lettering. Delivery is at least once: a worker crash after sending but before recording success can deliver the same single-use link again. A secret/provider change dead-letters incompatible jobs; request a fresh proof.

Local Compose explicitly runs the API in development with a mock sender. Signup/resend can return a `developmentVerificationUrl`; no email is sent. The proof is in a URL fragment to keep it out of proxy request paths. Production startup requires `EMAIL_PROVIDER=smtp`, a real sender and SMTP host/user/password, with verified TLS. Production responses never contain a preview link. Credentials belong in the deployment secret store.

Authentication integration tests require `NODE_ENV=test` and a dedicated `*_test` database. CI never contacts SMTP. Do not run the test cleanup against development or production data.
