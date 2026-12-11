# Wedding Planner

A collaborative wedding planner for events, guests, expenses, tasks, chat, and consent-based reminders.

## Requirements

- Node.js 24.24.0 (see `.nvmrc`), npm 10 or 11
- Docker Desktop with its Linux engine running (PostgreSQL 16)

## Development

1. Install the pinned Node version, then run `npm ci`.
2. Run `node scripts/setup-local.mjs` once to generate independent local credentials. Existing environment files are never overwritten.
3. Run `docker compose --env-file .env -f infra/docker-compose.yml up --build --wait` to build and start PostgreSQL, API, and web containers automatically.
4. Open `http://localhost:8080`.

To stop the stack while keeping data, run `docker compose --env-file .env -f infra/docker-compose.yml down`. Do not remove the database volume if it contains data you need. The role initialization script runs only for a new database volume.

For frontend/backend hot reload, start only `db` with Compose, run `npm run db:migrate` and `npm run build --workspace @wedding-planner/shared`, then run `npm run dev:api` and `npm run dev:web` in separate terminals. The runtime database role cannot create or drop tables. Migrations use a separate role. Compose runs migrations automatically before starting the API. Local HTTP is a development convenience; production requires HTTPS before using authenticated sessions.

Optional synthetic sample data: set a strong, unique `SEED_PASSWORD` in the API environment, then run `npm run db:seed` with `NODE_ENV=development` and `NOTIFICATION_PROVIDER=mock`. The sample account is `demo@example.test`. The script is idempotent, refuses production execution, never prints credentials, and never grants guest consent.

`npm run check` runs foundation checks, lint, formatting, TypeScript, tests with an 80% backend service coverage gate, and production builds. Authentication endpoints and local verification previews are described in [authentication](docs/authentication.md).

The user-approved [runtime decision](docs/adr/0001-runtime.md) updates Node 20 to supported Node 24. The supplied [implementation plan](wedding-planner-plan-and-prompt.md) defines the 22 implementation steps. See [implementation status](docs/implementation-status.md) for verified progress and blockers. The initial scaffold is not a production release.

## Repository workflow

Use Conventional Commits on feature branches, with a pull request into `main`. Validate each numbered step before committing it. Production deployment, provider credentials, branch protection, and signing require environment-specific configuration.
