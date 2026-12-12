import assert from 'node:assert/strict';
import { Client } from 'pg';
import { ensureManagedRoles } from '../apps/api/scripts/setup-managed-db.mjs';
const raw = process.env.MANAGED_TEST_URL,
  url = raw ? new URL(raw) : null;
if (
  process.env.NODE_ENV !== 'test' ||
  !url ||
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  !url.pathname.endsWith('_test')
)
  throw new Error('Managed role checks require an isolated localhost *_test database');
const appPassword = 'ab'.repeat(32),
  migrationPassword = 'cd'.repeat(32),
  admin = new Client({ connectionString: raw }),
  appUrl = new URL(raw),
  migrationUrl = new URL(raw);
appUrl.username = 'wedding_app';
appUrl.password = appPassword;
migrationUrl.username = 'wedding_migrator';
migrationUrl.password = migrationPassword;
let app, migrator;
try {
  await admin.connect();
  assert.equal(
    (await admin.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0]
      .rolsuper,
    false,
  );
  await ensureManagedRoles(admin, appPassword, migrationPassword, url.pathname.slice(1));
  await ensureManagedRoles(admin, appPassword, migrationPassword, url.pathname.slice(1));
  app = new Client({ connectionString: appUrl.toString() });
  migrator = new Client({ connectionString: migrationUrl.toString() });
  await app.connect();
  await migrator.connect();
  await migrator.query(
    'CREATE TABLE public.synthetic_permission_probe(id integer PRIMARY KEY,value text)',
  );
  await app.query('INSERT INTO public.synthetic_permission_probe(id,value) VALUES($1,$2)', [
    1,
    'synthetic',
  ]);
  assert.equal(
    (await app.query('SELECT value FROM public.synthetic_permission_probe WHERE id=$1', [1]))
      .rows[0].value,
    'synthetic',
  );
  await assert.rejects(
    () => app.query('CREATE TABLE public.forbidden_probe(id integer)'),
    (error) => error.code === '42501',
  );
  await assert.rejects(
    () => app.query('DROP TABLE public.synthetic_permission_probe'),
    (error) => error.code === '42501',
  );
  await migrator.query('DROP TABLE public.synthetic_permission_probe');
  console.log(
    'Managed roles verified with a non-superuser database owner, bound passwords, idempotent setup and app DDL restrictions.',
  );
} finally {
  await Promise.allSettled([app?.end(), migrator?.end(), admin.end()]);
}
