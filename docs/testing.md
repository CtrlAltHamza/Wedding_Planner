# Testing

Run `npm ci` with the Node version in `.nvmrc`. `npm run check` runs ESLint, formatting, TypeScript, service tests with coverage and production builds. Integration tests require a dedicated database ending in `_test` and `NODE_ENV=test`; CI refuses to silently skip them.

## Browser and accessibility

On an isolated local test checkout, generate temporary credentials with `node scripts/setup-local.mjs`, then start `docker compose --env-file .env -f infra/docker-compose.yml -f infra/docker-compose.e2e.yml up --build --wait`. Install Chromium using `npx playwright install --with-deps chromium` and run `npm run test:e2e`.

The CI runner tears down its disposable stack and volume after tests. Do not delete a local database volume containing wedding data you intend to keep.

Playwright runs desktop and mobile Chromium. The planning journey covers signup/verification/login, wedding/event/guest creation, consent and event assignment, exact expense amounts, keyboard edits/undo, payments and private receipts, cross-tab live chat with hostile text, mock reminder scheduling, report generation/download and session restore. Axe checks each planning screen in both themes. The tests cannot target a non-localhost URL and never contact real email or WhatsApp providers.

Failure traces, screenshots, axe JSON and HTML reports are retained for seven days. They contain synthetic data only.

## Bounded load

The k6 smoke scenario ramps to three virtual users over 35 seconds. It creates a synthetic verified account and wedding, exercises login and expense writes/reads, checks error rate and p95 latency, and removes that wedding. Only localhost and development mock email are allowed. The E2E override raises rate limits only in this disposable stack.

Run the digest-pinned k6 image in `.github/workflows/e2e.yml` with `load/smoke.js`. Docker host networking is used on the Linux runner. Windows users can use a local k6 executable against Docker Desktop.

Smoke thresholds guard against regressions on CI hardware. They do not establish production capacity; measure realistic concurrency and resources before public deployment.

## Hosting, monitoring and preferences

The browser stack simulates the production split: JSON/auth requests pass through a trusted Nginx frontend proxy while chat and binary transfers use a different loopback hostname. It verifies host-scoped cookie sessions, CORS and Bearer-only files across those origins. The installed Vercel SDK also has a native continuation/header contract check.

Native tests check semantic release rules, allowed provider origins, bounded deployment polling, secret-safe errors and mandatory production reviewer detection. A separate disposable PostgreSQL container verifies managed-role bootstrap with a non-superuser owner, idempotent setup and denied runtime DDL. Production credentials are never used by those tests.

promtool checks collector syntax, alert rules and fixtures for real failures, mock exclusion and future schedules. Metrics tests cover private authorization, fixed labels, cumulative histogram buckets, bounded cardinality and real PostgreSQL aggregates. Feature-flag tests cover authentication, role/tenant isolation, strict input, persisted state and audit; the browser journey toggles charts without hiding expense records.

The final review generates a synthetic bilingual multipage PDF and rasterizes it for visual inspection. Font mappings alone do not establish correct layout or reading order. Review evidence is synthetic and retained briefly in CI artifacts.
