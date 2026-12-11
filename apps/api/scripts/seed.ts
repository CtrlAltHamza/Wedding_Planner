import argon2 from 'argon2';
import { createDatabase, withTransaction } from '../src/db.js';
import { encryptPhone, phoneHash } from '../src/phone.js';

if (process.env.NODE_ENV !== 'development' || process.env.NOTIFICATION_PROVIDER !== 'mock') {
  throw new Error('Sample data is restricted to development with the mock notification provider');
}
const password = process.env.SEED_PASSWORD ?? '';
if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,128}$/.test(password)) {
  throw new Error('Set SEED_PASSWORD to a strong, unique development-only password');
}
const url = process.env.MIGRATION_DATABASE_URL;
const phoneKey = process.env.PHONE_ENCRYPTION_KEY;
if (!url || !phoneKey)
  throw new Error('Configure migration access and phone encryption before seeding');
const pool = createDatabase(url);

try {
  const hash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
  await withTransaction(pool, async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext('wedding-planner-development-seed'))");
    await db.query(
      'INSERT INTO users(email,display_name,password_hash,verified_at) VALUES($1,$2,$3,now()) ON CONFLICT(email) DO NOTHING',
      ['demo@example.test', 'Demo Planner', hash],
    );
    const owner = (
      await db.query<{ id: string }>('SELECT id FROM users WHERE email=$1', ['demo@example.test'])
    ).rows[0]!;
    const exists = await db.query('SELECT id FROM weddings WHERE created_by=$1 AND name=$2', [
      owner.id,
      'Sample wedding',
    ]);
    if (exists.rowCount) return;
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + 90);
    date.setUTCHours(14, 0, 0, 0);
    const wedding = (
      await db.query<{ id: string }>(
        'INSERT INTO weddings(created_by,name,wedding_date,total_budget_minor) VALUES($1,$2,$3,$4) RETURNING id',
        [owner.id, 'Sample wedding', date.toISOString().slice(0, 10), 250000000],
      )
    ).rows[0]!;
    await db.query('INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,$3)', [
      wedding.id,
      owner.id,
      'owner',
    ]);
    const event = (
      await db.query<{ id: string }>(
        'INSERT INTO events(wedding_id,name,type,starts_at,venue) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [wedding.id, 'Sample Walima', 'walima', date.toISOString(), 'Example venue'],
      )
    ).rows[0]!;
    const phone = '+12025550101';
    const guest = (
      await db.query<{ id: string }>(
        'INSERT INTO guests(wedding_id,name,phone_ciphertext,phone_hash) VALUES($1,$2,$3,$4) RETURNING id',
        [
          wedding.id,
          'Example Guest',
          encryptPhone(phone, wedding.id, phoneKey),
          phoneHash(phone, wedding.id, phoneKey),
        ],
      )
    ).rows[0]!;
    await db.query('INSERT INTO event_guests(wedding_id,event_id,guest_id) VALUES($1,$2,$3)', [
      wedding.id,
      event.id,
      guest.id,
    ]);
    for (const [category, amount] of Object.entries({
      food: 100000000,
      hall: 80000000,
      decor: 30000000,
      photography: 20000000,
      transport: 5000000,
      attire: 10000000,
      other: 5000000,
    })) {
      await db.query('INSERT INTO budgets(wedding_id,category,amount_minor) VALUES($1,$2,$3)', [
        wedding.id,
        category,
        amount,
      ]);
    }
    await db.query('INSERT INTO vendors(wedding_id,name,category) VALUES($1,$2,$3)', [
      wedding.id,
      'Sample caterer',
      'food',
    ]);
    await db.query(
      'INSERT INTO expenses(wedding_id,event_id,description,amount_minor,currency,category) VALUES($1,$2,$3,$4,$5,$6)',
      [wedding.id, event.id, 'Sample catering estimate', 40000000, 'PKR', 'food'],
    );
    for (const title of [
      'Confirm the sample venue',
      'Review the guest list',
      'Plan the photography schedule',
    ]) {
      await db.query('INSERT INTO tasks(wedding_id,event_id,title) VALUES($1,$2,$3)', [
        wedding.id,
        event.id,
        title,
      ]);
    }
    await db.query(
      'INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id) VALUES($1,$2,$3,$4,$5)',
      [wedding.id, owner.id, 'seed', 'wedding', wedding.id],
    );
  });
  console.log('Synthetic development sample data is ready. No guest consent was granted.');
} catch {
  console.error('Development seed failed. Check configuration and migration state.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
