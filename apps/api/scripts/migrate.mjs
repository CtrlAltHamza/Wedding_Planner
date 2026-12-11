import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import pg from 'pg';

const databaseUrl = process.env.MIGRATION_DATABASE_URL;
if (!databaseUrl)
  throw new Error(
    'MIGRATION_DATABASE_URL must be configured separately from the app database role',
  );

try {
  await runner({
    databaseUrl,
    dir: fileURLToPath(new URL('../migrations', import.meta.url)),
    direction: 'up',
    migrationsTable: 'schema_migrations',
    singleTransaction: true,
    checkOrder: true,
    log: () => {},
  });
  const client = new pg.Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    await client.query('REVOKE ALL ON TABLE public.schema_migrations FROM wedding_app');
  } finally {
    await client.end();
  }
  console.log('Database migrations applied.');
} catch (error) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
  console.error(
    `Database migration failed (code ${code}). No credentials or row data were logged.`,
  );
  process.exitCode = 1;
}
