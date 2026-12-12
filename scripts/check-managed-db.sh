#!/bin/sh
set -eu
# This container and its database are disposable and exist only for this check.
test "${CI:-}" = true || { echo "Use the isolated CI job for managed-role verification."; exit 1; }
container=managed-db-check
cleanup() { docker rm -f "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM
docker run --detach --name "$container" --publish 127.0.0.1:5434:5432 \
  -e POSTGRES_DB=managed_roles_test -e POSTGRES_PASSWORD=ci-admin-password \
  postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6 >/dev/null
attempt=0
until docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d managed_roles_test >/dev/null 2>&1; do
  attempt=$((attempt + 1)); test "$attempt" -lt 30 || exit 1; sleep 1
done
docker exec "$container" psql -U postgres -d managed_roles_test -v ON_ERROR_STOP=1 -c "CREATE ROLE render_owner LOGIN NOSUPERUSER NOCREATEDB CREATEROLE PASSWORD 'ci-bootstrap-password'; ALTER DATABASE managed_roles_test OWNER TO render_owner;" >/dev/null
NODE_ENV=test MANAGED_TEST_URL=postgres://render_owner:ci-bootstrap-password@127.0.0.1:5434/managed_roles_test node scripts/managed-db-integration.mjs
