#!/bin/sh
set -eu

# The application never receives admin or migration credentials.
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=ON_ERROR_STOP=1 \
  --set=app_password="$APP_DATABASE_PASSWORD" \
  --set=migration_password="$MIGRATION_DATABASE_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE wedding_app LOGIN PASSWORD %L', :'app_password') \gexec
SELECT format('CREATE ROLE wedding_migrator LOGIN PASSWORD %L', :'migration_password') \gexec
ALTER SCHEMA public OWNER TO wedding_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO wedding_app;
ALTER DEFAULT PRIVILEGES FOR ROLE wedding_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wedding_app;
ALTER DEFAULT PRIVILEGES FOR ROLE wedding_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO wedding_app;
SQL
