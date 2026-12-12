# Contributing

Use Node.js from `.nvmrc` and npm workspaces. Work on `feat/<description>` or `fix/<description>` and open a pull request into `main`.

Run `npm run check` before committing. Use Conventional Commits, for example `feat(auth): rotate refresh tokens`. Keep each implementation step independently reviewable. Add meaningful tests for security and behavior changes.

Do not commit secrets or personal guest data. Use parameterized SQL, shared Zod schemas, integer money amounts, and wedding membership checks. Do not bypass failing checks or claim checks passed when the environment prevented execution.

Before release, also run the CI migration checks, dependency/secret/CodeQL/image scans, monitoring rule tests and browser/load jobs. Keep production deployment behind the configured required reviewer. Main requires a review, passing checks and signed commits; source files cannot enable those repository settings.

Use additive migrations compatible with the previous API during a rollout. Document data/key changes and recovery steps. Never run integration cleanup or migration round trips against real wedding data.
