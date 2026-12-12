import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

const databaseUrl = process.env.MIGRATION_DATABASE_URL;
if (
  process.env.NODE_ENV !== 'test' ||
  !databaseUrl ||
  !new URL(databaseUrl).pathname.endsWith('_test')
) {
  throw new Error(
    'Migration round trips are restricted to isolated *_test databases with NODE_ENV=test',
  );
}
const options = {
  databaseUrl,
  dir: fileURLToPath(new URL('../migrations', import.meta.url)),
  migrationsTable: 'schema_migrations',
  singleTransaction: true,
  checkOrder: true,
  log: () => {},
};

try {
  await runner({ ...options, direction: 'down', count: 1 });
  await runner({ ...options, direction: 'up' });
  const reapplied = await runner({ ...options, direction: 'up' });
  if (reapplied.length !== 0) throw new Error('Migration history was not idempotent');
  console.log('Isolated migration rollback, reapply, and idempotence checks passed.');
} catch {
  console.error('Isolated migration round-trip check failed.');
  process.exitCode = 1;
}
