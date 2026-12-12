# Expenses, budgets and receipts

All finance routes live under `/api/weddings/{weddingId}`. Members may read. Editors and owners may write. Membership is checked before parsing file bodies and rechecked in the service transaction. Records, referenced events and vendors are scoped to the wedding.

## Amounts and totals

Amounts use integer minor units, bounded by PostgreSQL's positive integer range. The API rejects floating amounts and a currency different from the wedding currency. The wedding's total budget and per-category budgets are separate planning targets.

Expense DTOs derive paidMinor, outstandingMinor and status (unpaid, partial or paid) from recorded payments. Changing an expense below its paid amount and payments above its total are rejected. A wedding lock serializes overlapping writes; database payment triggers provide additional integrity checks.

`GET /financial-summary` returns total budget, category budget sum, committed expenses, recorded payments, outstanding amount, category breakdown and a daily timeline. Commitments and payments are aggregated separately so multiple payments cannot multiply an expense's total. Payment dates use the wedding's timezone; expense dates are explicit calendar dates. Unsafe aggregate integers are rejected rather than rounded.

## Endpoints

- `GET/POST /expenses`, `GET/PATCH/DELETE /expenses/{id}`: expense CRUD.
- `GET/POST /expenses/{id}/payments`, `DELETE /expenses/{id}/payments/{paymentId}`: record or remove payments.
- `GET /budgets`, `PUT /budgets/{category}`, `PUT /budgets`: read, set one category or atomically set a batch.
- `GET /financial-summary`: chart-ready aggregates.
- `POST /expenses/import.csv`, `GET /expenses/export.csv`: atomic CSV import and formula-safe export.
- `GET/POST /expenses/{id}/receipts`, `GET/DELETE /expenses/{id}/receipts/{receiptId}`: receipt metadata, upload, download and removal.

Expense lists support limit/offset, description search, category, eventId, payment status, direction and sorting by incurredOn, createdAt, description or amountMinor. Payment and receipt lists accept limit/offset. Category budgets have at most seven entries. Live Zod-derived inputs are in `/api/openapi.json`.

## CSV

Send UTF-8 `text/csv`, at most 256 KiB and 500 data rows. Headers, in order: eventId, description, amountMinor, currency, category, vendorId, incurredOn. Empty vendor IDs become null; empty incurred dates default to the wedding's current local date. Import validates all rows, then inserts within one transaction; a bad reference rolls back the entire import. Error responses identify a row number without echoing cells.

The parser handles quoted commas, embedded newlines, escaped quotes, BOM and CRLF. It rejects malformed quoting, invalid UTF-8 and excessive fields or field lengths. Exports quote every cell and prefix formula-leading or control-leading cells with an apostrophe, including formulas after whitespace. Such protective apostrophes remain literal text on reimport.

Direct exports are limited to 10,000 rows; larger datasets should use queued reports once implemented.

## Receipts

Send the raw JPEG, PNG or PDF body with its exact Content-Type and an `X-Filename` header. Maximum size is 5 MiB. Filenames exclude paths and control characters; file signatures must match the media type. These checks validate type and size, not the safety of arbitrary document contents.

Files remain private in PostgreSQL, with a SHA-256 integrity digest. Metadata lists omit file data. Download requires current wedding membership and returns an attachment as application/octet-stream with a sandbox CSP and no-store policy. The app does not render uploaded documents. Deletes and uploads write audit records without filename or file contents.
