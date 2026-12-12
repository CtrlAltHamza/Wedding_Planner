# Deployment: Vercel frontend and Render backend

This configuration is prepared for production but has not provisioned resources. The paid Render Blueprint requires a reviewed quote before applying. Local development still uses Docker Compose. Do not put credentials in chat, source, screenshots or build arguments.

## Request paths

Vercel serves the React SPA. Its middleware overwrites the private proxy proof and verified client-IP headers before forwarding normal JSON and cookie-authenticated requests to Render. Secure, HttpOnly, SameSite=Strict refresh cookies stay on the frontend origin; the access token stays in memory. Render trusts exactly one platform proxy hop and accepts the extra client-IP header only with a timing-safe proof check. Both providers must use the same independently generated 32-byte hexadecimal PROXY_SHARED_SECRET.

Socket.IO and authenticated binary requests go directly to Render with a short-lived Bearer token and credentials omitted. This avoids the Vercel middleware request-body limit for receipt uploads. Set VITE_API_ORIGIN at frontend build time. CORS and Socket.IO must allow only the chosen Vercel production origin; never use a wildcard or all preview domains. API responses explicitly disable browser and CDN caching.

## Provisioning checklist

1. Review render.yaml in Render, confirm current resource prices, region and PostgreSQL 16, and approve charges before applying. Its paid API and database plans are deliberate; Render free services have sleeping/expiration and SMTP restrictions. No resources have been created by this repository.
2. Publish the verified GHCR release images. Make only the intended image packages public, or configure a narrowly scoped Render registry credential for private packages. The API and migration images must be accessible to their respective deploy runners.
3. Create the Render database and API service from the reviewed Blueprint. Disable automatic deploys; only the protected release pipeline should change production. For first setup, keep the service unexposed or suspended until roles, migrations and secrets are ready.
4. Create a Vercel project linked to CtrlAltHamza/Wedding_Planner with the repository root as its root directory, Node 24, and Vite. vercel.mjs supplies the monorepo build/output settings. Automatic Git deployments are disabled by configuration; avoid an unreviewed initial production import.
5. Choose the stable Vercel production domain. Set WEB_ORIGIN to that exact HTTPS origin on Render. Set DATABASE_URL to the internal Render URL with the wedding_app username and its own password. Never give the running API the admin or migration credentials.
6. Set the Render secrets listed in render.yaml. Generate separate random keys; JWT_SECRET, PHONE_ENCRYPTION_KEY, REPORT_SIGNING_SECRET and PROXY_SHARED_SECRET must not be reused. Configure a real SMTP account for verification email; WhatsApp remains mock until Meta credentials, approved templates and consenting test recipients are intentionally configured.
7. Create a GitHub environment named production. Add at least one required reviewer and restrict deployment branches/tags to release tags and the protected main workflow. Configure main with required review, CI, security and browser checks, and signed commits. These repository settings are not installed by the YAML files.
8. Populate the following encrypted environment secrets and non-secret variables using provider/GitHub settings. Never paste their values into issues or chat.
9. Review the release, approve the production job, then verify signup/verification/login, cookie rotation, cross-origin chat, receipt upload/download and report download on the actual deployed domains. Mock WhatsApp status must remain clearly labelled.

## Protected GitHub environment

| Name                        | Kind                      | Purpose                                                                |
| --------------------------- | ------------------------- | ---------------------------------------------------------------------- |
| RENDER_API_KEY              | Secret                    | Deploy permission for the intended Render workspace                    |
| VERCEL_TOKEN                | Secret                    | Deploy permission for the intended Vercel project/team                 |
| PROXY_SHARED_SECRET         | Secret                    | Same proof configured on the Render API; server runtime only on Vercel |
| MIGRATION_DATABASE_URL      | Secret                    | External Render URL for wedding_migrator, database wedding             |
| DATABASE_ADMIN_URL          | Optional bootstrap secret | External owner URL, only for first role setup; remove after setup      |
| APP_DATABASE_PASSWORD       | Optional bootstrap secret | Separate 64-hex app password                                           |
| MIGRATION_DATABASE_PASSWORD | Optional bootstrap secret | Separate 64-hex migration password                                     |
| RENDER_SERVICE_ID           | Variable                  | srv- identifier                                                        |
| RENDER_API_ORIGIN           | Variable                  | HTTPS onrender.com origin                                              |
| VERCEL_PROJECT_ID           | Variable                  | prj_ identifier                                                        |
| VERCEL_TEAM_ID              | Optional variable         | team_ identifier                                                       |

The bootstrap script uses bound passwords, creates restricted login roles with a non-superuser database owner, and refuses to change existing role passwords or accept unexpected elevated roles. The migration wrapper enforces TLS hostname verification and the migration identity. Additive migrations run before deploying the API, so changes must remain compatible with the previous runtime until the rollout completes.

## Release behavior and recovery

release.yml validates Conventional Commit semantic versioning, runs CI/security/browser checks, builds SHA and version tags with SBOM/provenance, creates release notes and an annotated tag, and calls deploy.yml directly. GitHub's own token does not trigger a second workflow from its tag push; the explicit reusable call handles this. Externally pushed release tags run the full checks again before deployment.

deploy.yml rejects tags outside main history and refuses to deploy if production has no required reviewer. After approval it applies migrations, deploys the exact SHA API image, waits for readiness, and deploys the same Git SHA to Vercel. No provider auto-deploy hook bypasses the gate. Provider errors report status only, not response bodies containing secrets.

Production must first have a reviewed signed merge and passing checks. No deployment, release tag, branch protection or required reviewer has been configured merely by committing these files.

If Render fails, Vercel is not changed. If the frontend fails after the API succeeds, retain the prior frontend while repairing the build; API migrations must support it. Roll back Render to the previous verified image and Vercel to its previous deployment using provider controls. Do not automatically run destructive down migrations in production. Restore PostgreSQL from a verified backup when data recovery is required.
