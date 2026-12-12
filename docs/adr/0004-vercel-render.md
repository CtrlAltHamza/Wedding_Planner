# ADR 0004: Vercel frontend and Render backend

Status: Chosen by the user.

Host the React/Vite SPA on Vercel and Express, Socket.IO and PostgreSQL on Render. Use a first-party /api middleware proxy for JSON and cookie authentication, preserving Secure host-scoped SameSite=Strict refresh cookies. Trust forwarded client addresses only with a private shared proof.

Use direct Render HTTPS/WSS for authenticated binary transfers and chat. Vercel middleware has a request-body limit below the configured receipt limit. Keep access credentials in memory, omit cookies on binary requests, and configure an exact frontend CORS allowlist. The public API origin may enter frontend build configuration; the private proof must not.

Deploy both services from the same verified Git SHA after CI, scans, image publication, release creation and a protected production approval. Run migrations separately before the API rollout. Provider auto-deploys must not bypass this pipeline. Provisioning and paid plans still require actual provider access and a reviewed cost decision.
