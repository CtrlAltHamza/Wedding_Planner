import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase, withTransaction } from './db.js';
import { encryptPhone, phoneHash } from './phone.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl)
  throw new Error('CI must provide TEST_DATABASE_URL; database checks cannot be skipped');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test'))) {
  throw new Error('Database tests require NODE_ENV=test and an isolated *_test database');
}

describe.skipIf(!testUrl)('PostgreSQL integrity and runtime privileges', () => {
  const db = createDatabase(testUrl!);
  const master = randomBytes(32).toString('hex');
  afterAll(() => db.end());

  async function fixture() {
    return withTransaction(db, async (client) => {
      const user = (
        await client.query<{ id: string }>(
          'INSERT INTO users(email,display_name,password_hash) VALUES($1,$2,$3) RETURNING id',
          [`${randomUUID()}@example.test`, 'Synthetic planner', 'not-a-login-credential'],
        )
      ).rows[0]!;
      const wedding = (
        await client.query<{ id: string }>(
          'INSERT INTO weddings(created_by,name,wedding_date) VALUES($1,$2,$3) RETURNING id',
          [user.id, 'Test wedding', '2027-06-01'],
        )
      ).rows[0]!;
      await client.query('INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,$3)', [
        wedding.id,
        user.id,
        'owner',
      ]);
      const event = (
        await client.query<{ id: string }>(
          'INSERT INTO events(wedding_id,name,starts_at) VALUES($1,$2,$3) RETURNING id',
          [wedding.id, 'Test event', '2027-06-01T14:00:00Z'],
        )
      ).rows[0]!;
      return { user: user.id, wedding: wedding.id, event: event.id };
    });
  }

  it('bounds statements and recovers a pooled connection after a canceled query', async () => {
    expect((await db.query('SHOW statement_timeout')).rows[0].statement_timeout).toBe('15s');
    expect(
      (await db.query('SHOW idle_in_transaction_session_timeout')).rows[0]
        .idle_in_transaction_session_timeout,
    ).toBe('30s');
    await expect(
      withTransaction(db, async (client) => {
        await client.query("SET LOCAL statement_timeout='100ms'");
        await client.query('SELECT pg_sleep(1)');
      }),
    ).rejects.toMatchObject({ code: '57014' });
    expect((await db.query('SELECT 1 AS healthy')).rows[0].healthy).toBe(1);
  });

  it('prevents the application role from changing schema or migration history', async () => {
    const result = await db.query<{ allowed: boolean }>(
      "SELECT has_schema_privilege(current_user,'public','CREATE') AS allowed",
    );
    expect(result.rows[0]!.allowed).toBe(false);
    await expect(
      db.query('CREATE TABLE forbidden_runtime_table(id integer)'),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(db.query('DELETE FROM schema_migrations')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(db.query('DELETE FROM audit_logs')).rejects.toMatchObject({ code: '42501' });
  });

  it('rejects cross-wedding guest assignments at the database boundary', async () => {
    const a = await fixture();
    const b = await fixture();
    const phone = '+12025550101';
    const guest = (
      await db.query<{ id: string }>(
        'INSERT INTO guests(wedding_id,name,phone_ciphertext,phone_hash) VALUES($1,$2,$3,$4) RETURNING id',
        [
          a.wedding,
          'Example Guest',
          encryptPhone(phone, a.wedding, master),
          phoneHash(phone, a.wedding, master),
        ],
      )
    ).rows[0]!;
    await expect(
      db.query('INSERT INTO event_guests(wedding_id,event_id,guest_id) VALUES($1,$2,$3)', [
        b.wedding,
        b.event,
        guest.id,
      ]),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('rejects invalid roles and consent without an evidence source', async () => {
    const f = await fixture();
    await expect(
      db.query('UPDATE wedding_members SET role=$1 WHERE wedding_id=$2', [
        'administrator',
        f.wedding,
      ]),
    ).rejects.toMatchObject({ code: '23514' });
    const phone = '+12025550101';
    await expect(
      db.query(
        'INSERT INTO guests(wedding_id,name,phone_ciphertext,phone_hash,consent_given_at) VALUES($1,$2,$3,$4,now())',
        [
          f.wedding,
          'Example Guest',
          encryptPhone(phone, f.wedding, master),
          phoneHash(phone, f.wedding, master),
        ],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('enforces integer amounts, currency, and payment totals under concurrency', async () => {
    const f = await fixture();
    const insert =
      'INSERT INTO expenses(wedding_id,event_id,description,amount_minor,currency,category) VALUES($1,$2,$3,$4,$5,$6) RETURNING id';
    await expect(
      db.query(insert, [f.wedding, f.event, 'Invalid amount', 1.5, 'PKR', 'food']),
    ).rejects.toMatchObject({ code: '22P02' });
    await expect(
      db.query(insert, [f.wedding, f.event, 'Wrong currency', 100, 'USD', 'food']),
    ).rejects.toMatchObject({ code: '23514' });
    const expense = (
      await db.query<{ id: string }>(insert, [
        f.wedding,
        f.event,
        'Test expense',
        100,
        'PKR',
        'food',
      ])
    ).rows[0]!;
    const attempts = await Promise.allSettled(
      [60, 60].map((amount) =>
        db.query(
          'INSERT INTO expense_payments(wedding_id,expense_id,amount_minor) VALUES($1,$2,$3)',
          [f.wedding, expense.id, amount],
        ),
      ),
    );
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failure = attempts.find((r) => r.status === 'rejected');
    expect(failure?.status === 'rejected' && failure.reason.code).toBe('23514');
    await expect(
      db.query('UPDATE expenses SET amount_minor=$1 WHERE id=$2', [50, expense.id]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('rolls back failed transactions and updates timestamps without interpreting SQL payloads', async () => {
    const f = await fixture();
    const payload = "'); DROP TABLE users; --";
    const before = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM weddings WHERE id=$1',
      [f.wedding],
    );
    await db.query('UPDATE weddings SET name=$1 WHERE id=$2', [payload, f.wedding]);
    const after = await db.query<{ name: string; updated_at: Date }>(
      'SELECT name,updated_at FROM weddings WHERE id=$1',
      [f.wedding],
    );
    expect(after.rows[0]!.name).toBe(payload);
    expect(after.rows[0]!.updated_at.getTime()).toBeGreaterThanOrEqual(
      before.rows[0]!.updated_at.getTime(),
    );
    const email = `${randomUUID()}@example.test`;
    await expect(
      withTransaction(db, async (client) => {
        await client.query('INSERT INTO users(email,display_name,password_hash) VALUES($1,$2,$3)', [
          email,
          'Rollback fixture',
          'not-a-login-credential',
        ]);
        throw new Error('Intentional rollback');
      }),
    ).rejects.toThrow('Intentional rollback');
    expect((await db.query('SELECT id FROM users WHERE email=$1', [email])).rowCount).toBe(0);
  });

  it('indexes every foreign key and provides update triggers for application tables', async () => {
    const unindexed =
      await db.query(`SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace n ON n.oid=t.relnamespace WHERE c.contype='f' AND n.nspname='public'
      AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid=c.conrelid
      AND i.indisvalid AND i.indpred IS NULL AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1] @> c.conkey)`);
    expect(unindexed.rows).toEqual([]);
    const missing = await db.query(`SELECT t.tablename FROM pg_tables t WHERE t.schemaname='public'
      AND t.tablename <> 'schema_migrations' AND NOT EXISTS (SELECT 1 FROM pg_trigger g
      WHERE g.tgrelid=to_regclass('public.' || t.tablename) AND g.tgname='touch_updated_at' AND NOT g.tgisinternal)`);
    expect(missing.rows).toEqual([]);
  });

  it('refuses production seeding and creates idempotent synthetic fixtures without consent', async () => {
    const exec = promisify(execFile);
    const cwd = fileURLToPath(new URL('../', import.meta.url));
    const password = `T3st!${randomBytes(24).toString('hex')}`;
    const env = {
      ...process.env,
      SEED_PASSWORD: password,
      PHONE_ENCRYPTION_KEY: master,
      NOTIFICATION_PROVIDER: 'mock',
    };
    await expect(
      exec(process.execPath, ['--import=tsx', 'scripts/seed.ts'], {
        cwd,
        env: { ...env, NODE_ENV: 'production' },
      }),
    ).rejects.toMatchObject({ stderr: expect.stringContaining('restricted to development') });
    const previous = await db.query('SELECT id FROM users WHERE email=$1', ['demo@example.test']);
    const first = await exec(process.execPath, ['--import=tsx', 'scripts/seed.ts'], {
      cwd,
      env: { ...env, NODE_ENV: 'development' },
    });
    expect(first.stdout).not.toContain(password);
    expect(first.stdout).not.toContain(master);
    const user = (
      await db.query<{ id: string; password_hash: string }>(
        'SELECT id,password_hash FROM users WHERE email=$1',
        ['demo@example.test'],
      )
    ).rows[0]!;
    if (!previous.rowCount) expect(await argon2.verify(user.password_hash, password)).toBe(true);
    await exec(process.execPath, ['--import=tsx', 'scripts/seed.ts'], {
      cwd,
      env: { ...env, NODE_ENV: 'development' },
    });
    expect(
      (
        await db.query('SELECT id FROM weddings WHERE created_by=$1 AND name=$2', [
          user.id,
          'Sample wedding',
        ])
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1', [
          user.id,
        ])
      ).rows[0]!.password_hash,
    ).toBe(user.password_hash);
    const guests = await db.query<{ consent_given_at: Date | null }>(
      'SELECT g.consent_given_at FROM guests g JOIN weddings w ON w.id=g.wedding_id WHERE w.created_by=$1 AND w.name=$2',
      [user.id, 'Sample wedding'],
    );
    expect(guests.rows.length).toBeGreaterThan(0);
    expect(guests.rows.every((guest) => guest.consent_given_at === null)).toBe(true);
  }, 15_000);
});
