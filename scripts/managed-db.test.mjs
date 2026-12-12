import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureManagedRoles } from '../apps/api/scripts/setup-managed-db.mjs';
function fixture(fail = false, name = 'wedding') {
  const calls = [];
  return {
    calls,
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql === 'SELECT current_database() AS name') return { rows: [{ name }] };
      if (fail && sql === 'ALTER SCHEMA public OWNER TO wedding_migrator')
        throw new Error('synthetic failure');
      return { rows: [] };
    },
  };
}
test('managed roles use bound password values and restrict schema grants', async () => {
  const client = fixture(),
    app = 'ab'.repeat(32),
    migration = 'cd'.repeat(32);
  await ensureManagedRoles(client, app, migration);
  assert.equal(client.calls.at(-1).sql, 'COMMIT');
  assert.equal(client.calls.filter((call) => call.values).length, 2);
  for (const call of client.calls) assert(!call.sql.includes(app) && !call.sql.includes(migration));
  assert(client.calls.some((call) => call.sql === 'REVOKE CREATE ON SCHEMA public FROM PUBLIC'));
});
test('managed setup refuses unrelated databases, weak/reused passwords and rolls back failures', async () => {
  const app = 'ab'.repeat(32),
    migration = 'cd'.repeat(32);
  await assert.rejects(() => ensureManagedRoles(fixture(false, 'other_database'), app, migration));
  await assert.rejects(() => ensureManagedRoles(fixture(), 'weak', migration));
  await assert.rejects(() => ensureManagedRoles(fixture(), app, app));
  const client = fixture(true);
  await assert.rejects(() => ensureManagedRoles(client, app, migration));
  assert.equal(client.calls.at(-1).sql, 'ROLLBACK');
});
