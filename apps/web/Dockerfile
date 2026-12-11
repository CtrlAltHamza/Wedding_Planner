FROM node:20.20.2-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --no-fund
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build --workspace @wedding-planner/shared && npm run build --workspace @wedding-planner/web

FROM nginx/nginx-unprivileged:1.30.9-alpine-slim@sha256:169b069632fc542f6cee7a4bc7df2c50c27364faa26df14a0fbff44ea2092607 AS runtime
USER root
ARG BUSYBOX_VERSION=1.37.0-r32
RUN apk add --no-cache busybox=${BUSYBOX_VERSION} busybox-binsh=${BUSYBOX_VERSION} ssl_client=${BUSYBOX_VERSION}
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 CMD ["wget", "--quiet", "--spider", "http://127.0.0.1:8080/healthz"]
