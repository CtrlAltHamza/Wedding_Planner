# Wedding Planner

A collaborative wedding planner for events, guests, expenses, tasks, chat, and consent-based reminders.

## Requirements

- Node.js 20.19.5 (see `.nvmrc`), npm 10 or 11
- Docker Desktop with its Linux engine running (PostgreSQL 16)

## Development

1. Install the pinned Node version, then run `npm ci` once a lockfile has been generated.
2. Copy `apps/api/.env.example` to `apps/api/.env`. Generate independent secrets locally; never commit them.
3. Run `npm run build --workspace @wedding-planner/shared`.
4. Run `npm run dev:api` and `npm run dev:web` in separate terminals.

`npm run check` runs foundation checks, lint, formatting, TypeScript, tests, and production builds.

The supplied [implementation plan](wedding-planner-plan-and-prompt.md) defines the 22 implementation steps. See [implementation status](docs/implementation-status.md) for verified progress and blockers. The initial scaffold is not a production release.

## Repository workflow

Use Conventional Commits on feature branches, with a pull request into `main`. Validate each numbered step before committing it. Production deployment, provider credentials, branch protection, and signing require environment-specific configuration.
