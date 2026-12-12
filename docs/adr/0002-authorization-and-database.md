# ADR 0002: Tenant membership and separate database identities

Status: Accepted implementation of the supplied security plan.

Every wedding owns its planning records through explicit foreign keys. Services check current membership and required role, then repeat the check under the wedding transaction lock for mutations. Nonmembers receive 404; insufficient members receive 403. Composite references and negative integration tests enforce the same boundary across events, guests, tasks, expenses, messages and report jobs.

Use wedding_app for runtime DML and wedding_migrator for versioned DDL. Bootstrap the managed database with a separate owner only in a protected deployment job. Do not place DDL/owner credentials in the running API. RLS is a possible later defense; it is not enabled or claimed by this implementation.

This approach makes authorization explicit and testable, but the database application identity remains privileged across tenants. Membership and consent mutations are serialized, so long provider calls can hold the wedding lock; calls have bounded timeouts and queues use bounded batches.
