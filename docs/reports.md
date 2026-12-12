# Queued reports

Members can request budget, guest/RSVP and event-summary reports in PDF or CSV. Event scope is optional. Jobs are private to their requester and wedding. Creation, generation and downloads write audit entries without report content.

POST /api/weddings/{weddingId}/reports accepts kind, format and an optional eventId. It returns 202 with the queued job. GET the collection for your paginated history, and GET /{id} for status. A ready job includes a signed downloadUrl valid for at most five minutes.

Downloads require both the signed URL and a current Bearer session for the original requester, plus current wedding membership. Copying the URL does not grant access. The frontend must fetch the URL with its memory-held access token and create a local Blob download; a bare link in a new tab does not authenticate.

## Processing and privacy

PostgreSQL stores pending jobs, attempts, expiring leases and lease tokens. A separate nonoverlapping node-cron worker generates one queued report at a time. Current access is rechecked while taking a consistent wedding snapshot. Stale workers cannot replace a newer output. Transient generation failures retry up to five attempts; access, validation and size failures are terminal.

Outputs are encrypted using AES-256-GCM with a context-derived key separate from download signing and phone encryption. Wedding and job IDs authenticate the encryption envelope. Plain guest phones appear only in authorized in-memory generation and download. Stored outputs expire after 24 hours and are cleared by the worker. Rotating REPORT_SIGNING_SECRET invalidates old links and outputs; regenerate those reports.

Reports are bounded to 2000 records and 10 MiB including the encryption envelope. Guest and event scope can narrow a report. CSV uses the same formula protection as direct finance exports. Budget values are explicitly labelled as integer minor units; multiple payments do not multiply committed expense totals.

PDFs embed a pinned Noto Sans Arabic font with Latin/Arabic glyph coverage rather than relying on system fonts. The build fetches a fixed upstream commit and verifies its exact Git blob and length. The reproducible font binary is ignored in git; its OFL license is included. No runtime font download is needed in the container. User text is rendered as text, without HTML, scripts, external images or active links.

Reference: [PDFKit text and embedded fonts](https://pdfkit.org/docs/text.html).
