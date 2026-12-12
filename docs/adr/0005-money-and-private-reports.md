# ADR 0005: Integer money and private queued exports

Status: Accepted implementation of the supplied plan.

Store money in PostgreSQL integer minor units and validate integer ranges before writes. Aggregate commitments independently from payments, reject unsafe integer totals, and derive payment status/outstanding values. Browser formatting uses currency accounting precision, independently of locale cash display. Revision checks protect inline edits and undo against overwriting another change.

Generate reports in durable background jobs with explicit row/size bounds. Embed the integrity-checked OFL font for Latin/Arabic text. Encrypt retained outputs, derive storage/signing keys separately and require requester ownership, live membership and an expiring signature to download. Retain outputs for 24 hours. A copied URL does not grant access.

These limits support small wedding datasets and predictable memory use. Larger datasets need scoped exports or a separately designed streaming/object-storage pipeline.
