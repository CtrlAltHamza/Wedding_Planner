FROM node:24.24.0-alpine3.25@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --no-fund
COPY packages/shared packages/shared
COPY apps/web apps/web
ARG VITE_API_ORIGIN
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
