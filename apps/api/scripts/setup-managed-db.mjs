import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const password = /^[a-fA-F0-9]{64}$/;
export async function ensureManagedRoles(
  client,
  appPassword,
  migrationPassword,
  expectedDatabase = 'wedding',
) {
  if (
    expectedDatabase !== 'wedding' &&
    (process.env.NODE_ENV !== 'test' || !expectedDatabase.endsWith('_test'))
  )
    throw new Error('Invalid managed setup scope');
  if (
    !password.test(appPassword ?? '') ||
    !password.test(migrationPassword ?? '') ||
    appPassword === migrationPassword
  )
    throw new Error('Use separate 32-byte hexadecimal database passwords');
  const database = await client.query('SELECT current_database() AS name');
  if (database.rows[0]?.name !== expectedDatabase)
    throw new Error('Managed setup requires the wedding database');
  await client.query('BEGIN');
  try {
    await client.query(`CREATE OR REPLACE FUNCTION pg_temp.ensure_wedding_role(role_name text,role_password text) RETURNS void LANGUAGE plpgsql AS $$
  BEGIN
    IF role_name NOT IN ('wedding_app','wedding_migrator') THEN RAISE EXCEPTION 'Unsupported role'; END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD %L',role_name,role_password);
    ELSE
      IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR NOT rolcanlogin)) OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=role_name)) THEN
        RAISE EXCEPTION 'Existing role has unexpected privileges';
      END IF;
    END IF;
    IF role_name = 'wedding_migrator' THEN EXECUTE format('GRANT CREATE ON DATABASE %I TO wedding_migrator',current_database()); END IF;
  END;
  $$`);
    await client.query('SELECT pg_temp.ensure_wedding_role($1,$2)', ['wedding_app', appPassword]);
    await client.query('SELECT pg_temp.ensure_wedding_role($1,$2)', [
      'wedding_migrator',
      migrationPassword,
    ]);
    await client.query('GRANT wedding_migrator TO CURRENT_USER');
    await client.query('ALTER SCHEMA public OWNER TO wedding_migrator');
    await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await client.query('GRANT USAGE ON SCHEMA public TO wedding_app');
    await client.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE wedding_migrator IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO wedding_app',
    );
    await client.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE wedding_migrator IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO wedding_app',
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  let client;
  try {
    const raw = process.env.DATABASE_ADMIN_URL;
    if (!raw) throw new Error('Admin URL is required only for initial role setup');
    const url = new URL(raw);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname.endsWith('.render.com') ||
      url.pathname !== '/wedding'
    )
      throw new Error('Use the Render external URL for the wedding database');
    url.searchParams.set('sslmode', 'verify-full');
    const { Client } = await import('pg');
    client = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 10000 });
    await client.connect();
    await ensureManagedRoles(
      client,
      process.env.APP_DATABASE_PASSWORD,
      process.env.MIGRATION_DATABASE_PASSWORD,
    );
    console.log(
      'Least-privilege managed database roles are ready. Existing role passwords were preserved.',
    );
  } catch {
    console.error(
      'Managed database setup failed. Check the database, admin privileges and role configuration.',
    );
    process.exitCode = 1;
  } finally {
    await client?.end();
  }
}
