import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { AuthService } from './services/auth.js';
import { AuthorizationService } from './services/authorization.js';
import { FeatureFlagService } from './services/feature-flags.js';
import { CoreService } from './services/core.js';
import { MockEmailSender } from './services/email.js';
import { hashPassword } from './services/passwords.js';
import { testConfig } from '../test/config.js';
const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('Flags require isolated *_test database');
describe.skipIf(!testUrl)('database feature flags', () => {
  const db = createDatabase(testUrl!),
    config = testConfig({ DATABASE_URL: testUrl, RATE_LIMIT_MAX: '10000' }),
    access = new AuthorizationService(db),
    flags = new FeatureFlagService(access),
    core = new CoreService(db, access, config);
  let app: ReturnType<typeof createApp>,
    wedding: string,
    other: string,
    owner: string,
    viewer: string,
    editor: string,
    outsider: string;
  beforeAll(async () => {
    const password = 'Synthetic9!Planner',
      hash = await hashPassword(password),
      auth = await AuthService.create(db, config, new MockEmailSender(), { pause: async () => {} });
    const users = [];
    for (let i = 0; i < 4; i++)
      users.push(
        (
          await db.query(
            'INSERT INTO users(email,display_name,password_hash,verified_at) VALUES($1,$2,$3,now()) RETURNING id,email',
            [randomUUID() + '@example.test', 'Synthetic flag planner', hash],
          )
        ).rows[0]!,
      );
    wedding = String(
      (
        await core.createWedding(users[0].id, {
          name: 'Synthetic flags',
          weddingDate: '2027-06-01',
        })
      ).id,
    );
    other = String(
      (await core.createWedding(users[3].id, { name: 'Other flags', weddingDate: '2027-06-01' }))
        .id,
    );
    await db.query(
      "INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'viewer'),($1,$3,'editor')",
      [wedding, users[1].id, users[2].id],
    );
    const sessions = await Promise.all(
      users.map((user) => auth.login({ email: user.email, password })),
    );
    [owner, viewer, editor, outsider] = sessions.map((s) => s.accessToken) as [
      string,
      string,
      string,
      string,
    ];
    app = createApp({ config, database: db, authService: auth, authorization: access, flags });
  });
  afterAll(() => db.end());
  const base = () => '/api/weddings/' + wedding + '/flags';
  it('requires authentication and live wedding membership for reads and writes', async () => {
    expect((await request(app).get(base())).status).toBe(401);
    expect((await request(app).get(base()).auth(outsider, { type: 'bearer' })).status).toBe(404);
    expect(
      (
        await request(app)
          .put(base() + '/expense_charts')
          .auth(outsider, { type: 'bearer' })
          .send({ enabled: false })
      ).status,
    ).toBe(404);
    for (const token of [viewer, editor])
      expect(
        (
          await request(app)
            .put(base() + '/expense_charts')
            .auth(token, { type: 'bearer' })
            .send({ enabled: false })
        ).status,
      ).toBe(403);
  });
  it('persists a wedding-specific owner choice and records an audit entry', async () => {
    expect((await request(app).get(base()).auth(viewer, { type: 'bearer' })).body).toEqual({
      expenseCharts: true,
    });
    const changed = await request(app)
      .put(base() + '/expense_charts')
      .auth(owner, { type: 'bearer' })
      .send({ enabled: false });
    expect(changed.status).toBe(200);
    expect(
      (await request(app).get(base()).auth(viewer, { type: 'bearer' })).body.expenseCharts,
    ).toBe(false);
    expect(
      (
        await request(app)
          .get('/api/weddings/' + other + '/flags')
          .auth(outsider, { type: 'bearer' })
      ).body.expenseCharts,
    ).toBe(true);
    const audit = await db.query(
      "SELECT metadata FROM audit_logs WHERE wedding_id=$1 AND action='feature_flag.changed'",
      [wedding],
    );
    expect(audit.rows.at(-1)?.metadata).toEqual({ name: 'expense_charts', enabled: false });
    await request(app)
      .put(base() + '/expense_charts')
      .auth(owner, { type: 'bearer' })
      .send({ enabled: true })
      .expect(200);
    expect(
      (
        await db.query('SELECT count(*)::int AS n FROM feature_flags WHERE wedding_id=$1', [
          wedding,
        ])
      ).rows[0].n,
    ).toBe(1);
  });
  it('rejects unknown flags, injection strings, wrong types and extra fields', async () => {
    for (const name of ['arbitrary', "expense_charts';DROP TABLE users;--"])
      expect(
        (
          await request(app)
            .put(base() + '/' + encodeURIComponent(name))
            .auth(owner, { type: 'bearer' })
            .send({ enabled: false })
        ).status,
      ).toBe(400);
    for (const input of [{ enabled: 'false' }, { enabled: false, weddingId: other }, {}])
      expect(
        (
          await request(app)
            .put(base() + '/expense_charts')
            .auth(owner, { type: 'bearer' })
            .send(input)
        ).status,
      ).toBe(400);
  });
});
