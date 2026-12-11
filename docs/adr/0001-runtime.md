# ADR 0001: Supported Node.js runtime

Status: Accepted by the user on 2026-12-12.

## Context

The original plan fixed Node.js 20. The official [release schedule](https://github.com/nodejs/Release/blob/main/schedule.json) ended Node 20 support on 2026-04-30. Security scanning also found high and critical vulnerabilities in the original runtime image.

## Decision

Use Node.js 24, supported through 2028-04-30, with an exact version in `.nvmrc` and digest-pinned Alpine-based Docker images. Keep the remaining application stack specified in the original plan. Remove unused package management tools from the API runtime. Use current Node 24 type definitions and a committed npm lockfile.

## Consequences

CI, development instructions, TypeScript definitions and container builds use the same Node major. Native dependencies must be verified in the Alpine container. Updates require passing the application checks and container security scans; findings are not suppressed to pass a release gate.
