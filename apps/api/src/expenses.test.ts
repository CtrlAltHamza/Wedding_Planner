import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { AuthService } from './services/auth.js';
import { AuthorizationService } from './services/authorization.js';
import { CoreService } from './services/core.js';
import { ExpenseService } from './services/expenses.js';
import { MockEmailSender } from './services/email.js';
import { hashPassword } from './services/passwords.js';
import { testConfig } from '../test/config.js';
import { writeCsv, parseCsv } from './csv.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('Expense tests require an isolated *_test database');
const headers = [
  'eventId',
  'description',
  'amountMinor',
  'currency',
  'category',
  'vendorId',
  'incurredOn',
];
describe.skipIf(!testUrl)('expense, budget, payment and receipt boundaries', () => {
  const db = createDatabase(testUrl!),
    config = testConfig({
      DATABASE_URL: testUrl,
      RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_MAX: '1000',
    });
  const access = new AuthorizationService(db),
    core = new CoreService(db, access, config),
    service = new ExpenseService(access);
  let auth: AuthService, app: ReturnType<typeof createApp>, hash: string;
  let f: {
    owner: string;
    viewer: string;
    outsider: string;
    wedding: string;
    other: string;
    event: string;
    foreignEvent: string;
    ownerToken: string;
    viewerToken: string;
    outsiderToken: string;
  };
  const password = 'Synthetic9!Planner';
  beforeAll(async () => {
    hash = await hashPassword(password);
    auth = await AuthService.create(db, config, new MockEmailSender(), { pause: async () => {} });
    app = createApp({
      config,
      database: db,
      authService: auth,
      authorization: access,
      coreService: core,
      expenses: service,
    });
  });
  beforeEach(async () => {
    const users = [];
    for (let i = 0; i < 3; i++)
      users.push(
        (
          await db.query(
            'INSERT INTO users(email,display_name,password_hash,verified_at) VALUES($1,$2,$3,now()) RETURNING id,email',
            [randomUUID() + '@example.test', 'Synthetic planner', hash],
          )
        ).rows[0]!,
      );
    const wedding = String(
        (
          await core.createWedding(users[0].id, {
            name: 'Expense wedding',
            weddingDate: '2027-06-01',
            totalBudgetMinor: 1000,
          })
        ).id,
      ),
      other = String(
        (
          await core.createWedding(users[2].id, {
            name: 'Other wedding',
            weddingDate: '2027-06-01',
          })
        ).id,
      );
    await db.query("INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'viewer')", [
      wedding,
      users[1].id,
    ]);
    const event = String(
        (
          await core.create('events', wedding, users[0].id, {
            name: 'Event',
            startsAt: '2027-06-01T12:00:00Z',
          })
        ).id,
      ),
      foreignEvent = String(
        (
          await core.create('events', other, users[2].id, {
            name: 'Other event',
            startsAt: '2027-06-01T12:00:00Z',
          })
        ).id,
      );
    const sessions = await Promise.all(users.map((u) => auth.login({ email: u.email, password })));
    f = {
      owner: users[0].id,
      viewer: users[1].id,
      outsider: users[2].id,
      wedding,
      other,
      event,
      foreignEvent,
      ownerToken: sessions[0]!.accessToken,
      viewerToken: sessions[1]!.accessToken,
      outsiderToken: sessions[2]!.accessToken,
    };
  });
  afterAll(() => db.end());
  const endpoint = (method: 'get' | 'delete', path: string) => {
    const agent = request(app);
    return agent[method](path);
  };
  const base = () => '/api/weddings/' + f.wedding;
  const sample = (extra: Record<string, unknown> = {}) => ({
    eventId: f.event,
    description: 'Synthetic hall',
    amountMinor: 100,
    category: 'hall',
    ...extra,
  });
  const create = () => service.create(f.wedding, f.owner, sample());
  it('uses revisions to prevent stale edits and supports atomic category budget updates', async () => {
    const e = await create();
    expect(e.revision).toBe(1);
    const results = await Promise.allSettled([
      service.update(f.wedding, f.owner, String(e.id), {
        description: 'First',
        expectedRevision: 1,
      }),
      service.update(f.wedding, f.owner, String(e.id), {
        description: 'Second',
        expectedRevision: 1,
      }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect((await service.get(f.wedding, f.owner, String(e.id))).revision).toBe(2);
    await expect(
      service.update(f.wedding, f.owner, String(e.id), { expectedRevision: 2 }),
    ).rejects.toThrow();
    const response = await request(app)
      .put(base() + '/budgets')
      .auth(f.ownerToken, { type: 'bearer' })
      .send({
        items: [
          { category: 'hall', amountMinor: 100 },
          { category: 'food', amountMinor: 200 },
        ],
      });
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(2);
    expect(
      (
        await request(app)
          .put(base() + '/budgets')
          .auth(f.viewerToken, { type: 'bearer' })
          .send({ items: [{ category: 'hall', amountMinor: 100 }] })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .put(base() + '/budgets')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({
            items: [
              { category: 'hall', amountMinor: 1 },
              { category: 'hall', amountMinor: 2 },
            ],
          })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .put(base() + '/budgets')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({
            items: [
              { category: 'hall', amountMinor: 500 },
              { category: 'food', amountMinor: 1.5 },
            ],
          })
      ).status,
    ).toBe(400);
    expect(
      (await service.budgets(f.wedding, f.owner)).items.find((row) => row.category === 'hall')!
        .amountMinor,
    ).toBe(100);
  });
  it('creates and updates integer expenses with derived unpaid/partial/paid status and pagination', async () => {
    let r = await request(app)
      .post(base() + '/expenses')
      .auth(f.ownerToken, { type: 'bearer' })
      .send(sample({ incurredOn: '2027-06-01' }));
    expect(r.status).toBe(201);
    const id = r.body.id;
    expect(r.body).toMatchObject({
      amountMinor: 100,
      currency: 'PKR',
      paidMinor: 0,
      outstandingMinor: 100,
      status: 'unpaid',
    });
    r = await request(app)
      .get(base() + '/expenses/' + id)
      .auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    r = await request(app)
      .patch(base() + '/expenses/' + id)
      .auth(f.ownerToken, { type: 'bearer' })
      .send({ description: 'Updated', amountMinor: 120, incurredOn: '2027-06-02' });
    expect(r.status).toBe(200);
    expect(r.body.amountMinor).toBe(120);
    for (const sort of ['createdAt', 'description', 'amountMinor', 'incurredOn']) {
      r = await request(app)
        .get(
          base() +
            '/expenses?sort=' +
            sort +
            '&direction=asc&category=hall&eventId=' +
            f.event +
            '&status=unpaid&search=Updated&limit=1',
        )
        .auth(f.viewerToken, { type: 'bearer' });
      expect(r.status).toBe(200);
      expect(r.body.total).toBe(1);
      expect(r.body.items).toHaveLength(1);
    }
    expect((await service.list(f.wedding, f.owner, {})).total).toBe(1);
    expect(
      (
        await request(app)
          .get(base() + '/expenses?sort=unknown')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .delete(base() + '/expenses/' + id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(204);
    for (const method of ['get', 'delete'] as const)
      expect(
        (await endpoint(method, base() + '/expenses/' + id).auth(f.ownerToken, { type: 'bearer' }))
          .status,
      ).toBe(404);
    expect(
      (
        await request(app)
          .patch(base() + '/expenses/' + id)
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ description: 'Gone' })
      ).status,
    ).toBe(404);
  });
  it('rejects floating, negative, excessive and mass-assigned amounts or mismatched currency/references', async () => {
    for (const data of [
      sample({ amountMinor: 1.5 }),
      sample({ amountMinor: 0 }),
      sample({ amountMinor: 2147483648 }),
      sample({ currency: 'USD' }),
      sample({ weddingId: f.other }),
      sample({ eventId: f.foreignEvent }),
    ])
      expect(
        (
          await request(app)
            .post(base() + '/expenses')
            .auth(f.ownerToken, { type: 'bearer' })
            .send(data)
        ).status,
      ).toBe(400);
    const foreignVendor = await core.create('vendors', f.other, f.outsider, {
      name: 'Foreign',
      category: 'hall',
    });
    expect(
      (
        await request(app)
          .post(base() + '/expenses')
          .auth(f.ownerToken, { type: 'bearer' })
          .send(sample({ vendorId: foreignVendor.id }))
      ).status,
    ).toBe(400);
    const e = await create();
    for (const patch of [
      {},
      { amountMinor: 1.2 },
      { currency: 'USD' },
      { eventId: f.foreignEvent },
      { paidMinor: 999 },
    ])
      expect(
        (
          await request(app)
            .patch(base() + '/expenses/' + e.id)
            .auth(f.ownerToken, { type: 'bearer' })
            .send(patch)
        ).status,
      ).toBe(400);
  });
  it('records separate payments, rejects overpayment/lowering totals, and supports payment removal', async () => {
    const e = await create(),
      path = base() + '/expenses/' + e.id;
    let r = await request(app)
      .post(path + '/payments')
      .auth(f.ownerToken, { type: 'bearer' })
      .send({ amountMinor: 40, paidAt: '2027-06-01T23:00:00Z', reference: 'Synthetic receipt' });
    expect(r.status).toBe(201);
    const paymentId = r.body.id;
    expect((await service.get(f.wedding, f.owner, String(e.id))).status).toBe('partial');
    expect(
      (
        await request(app)
          .post(path + '/payments')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ amountMinor: 61 })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(path + '/payments')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ amountMinor: 1.1 })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(path)
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ amountMinor: 39 })
      ).status,
    ).toBe(400);
    await service.pay(f.wedding, f.owner, String(e.id), { amountMinor: 60 });
    expect((await service.get(f.wedding, f.owner, String(e.id))).status).toBe('paid');
    r = await request(app)
      .get(path + '/payments')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(2);
    expect(
      (
        await request(app)
          .delete(path + '/payments/' + paymentId)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .delete(path + '/payments/' + paymentId)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect((await service.get(f.wedding, f.owner, String(e.id))).paidMinor).toBe(60);
    expect(
      (
        await request(app)
          .post(base() + '/expenses/' + randomUUID() + '/payments')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ amountMinor: 1 })
      ).status,
    ).toBe(404);
  });
  it('serializes simultaneous payments so their sum cannot exceed the expense', async () => {
    const e = await create();
    const results = await Promise.allSettled([
      service.pay(f.wedding, f.owner, String(e.id), { amountMinor: 60 }),
      service.pay(f.wedding, f.owner, String(e.id), { amountMinor: 60 }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await service.get(f.wedding, f.owner, String(e.id))).paidMinor).toBe(60);
  });
  it('aggregates commitments/payments separately without join multiplication and uses wedding time for payment dates', async () => {
    const e = await service.create(f.wedding, f.owner, sample({ incurredOn: '2027-06-01' }));
    await service.pay(f.wedding, f.owner, String(e.id), {
      amountMinor: 30,
      paidAt: '2027-06-01T23:00:00Z',
    });
    await service.pay(f.wedding, f.owner, String(e.id), {
      amountMinor: 20,
      paidAt: '2027-06-02T00:00:00Z',
    });
    await service.create(
      f.wedding,
      f.owner,
      sample({ amountMinor: 200, category: 'food', incurredOn: '2027-06-03' }),
    );
    let r = await request(app)
      .put(base() + '/budgets/hall')
      .auth(f.ownerToken, { type: 'bearer' })
      .send({ amountMinor: 250 });
    expect(r.status).toBe(200);
    await service.setBudget(f.wedding, f.owner, 'hall', { amountMinor: 300 });
    await service.setBudget(f.wedding, f.owner, 'food', { amountMinor: 200 });
    r = await request(app)
      .get(base() + '/financial-summary')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      budgetMinor: 1000,
      categoryBudgetMinor: 500,
      committedMinor: 300,
      paidMinor: 50,
      outstandingMinor: 250,
    });
    expect(
      r.body.byCategory.find((v: { category: string }) => v.category === 'hall'),
    ).toMatchObject({ budgetMinor: 300, committedMinor: 100, paidMinor: 50 });
    expect(r.body.overTime.find((v: { date: string }) => v.date === '2027-06-02').paidMinor).toBe(
      50,
    );
    expect(
      (
        await request(app)
          .get(base() + '/budgets')
          .auth(f.viewerToken, { type: 'bearer' })
      ).body.items,
    ).toHaveLength(2);
    expect(
      (
        await request(app)
          .put(base() + '/budgets/hall')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ amountMinor: 1.5 })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .put(base() + '/budgets/invalid')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ amountMinor: 1 })
      ).status,
    ).toBe(400);
  });
  it('imports atomically, exports formula-safe CSV and reports invalid rows without raw content', async () => {
    const raw =
      headers.join(',') +
      '\r\n' +
      [f.event, '"=SUM(1,2)"', '123', 'PKR', 'hall', '', '2027-06-01'].join(',') +
      '\r\n';
    let r = await request(app)
      .post(base() + '/expenses/import.csv')
      .auth(f.ownerToken, { type: 'bearer' })
      .set('Content-Type', 'text/csv')
      .send(raw);
    expect(r.status).toBe(201);
    expect(r.body.imported).toBe(1);
    r = await request(app)
      .get(base() + '/expenses/export.csv')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('attachment');
    expect(parseCsv(Buffer.from(r.text))[1]![1]).toBe("'=SUM(1,2)");
    const valid = [f.event, 'Synthetic', '10', 'PKR', 'food', '', '2027-06-01'],
      foreign = [f.foreignEvent, 'Must roll back', '10', 'PKR', 'food', '', '2027-06-01'];
    const failed = await request(app)
      .post(base() + '/expenses/import.csv')
      .auth(f.ownerToken, { type: 'bearer' })
      .set('Content-Type', 'text/csv')
      .send(writeCsv(headers, [valid, foreign]));
    expect(failed.status).toBe(400);
    expect((await service.list(f.wedding, f.owner, {})).total).toBe(1);
    for (const csv of [
      'wrong\na',
      headers.join(',') +
        '\n' +
        [f.event, 'secret-payload', '1.5', 'PKR', 'hall', '', ''].join(','),
      headers.join(',') + '\na,b',
      headers.join(',') +
        '\n' +
        [f.event, 'secret-payload', '1', 'PKR', 'unknown', '', ''].join(','),
    ]) {
      r = await request(app)
        .post(base() + '/expenses/import.csv')
        .auth(f.ownerToken, { type: 'bearer' })
        .set('Content-Type', 'text/csv')
        .send(csv);
      expect(r.status).toBe(400);
      expect(r.text).not.toContain('secret-payload');
    }
    expect(
      (
        await request(app)
          .post(base() + '/expenses/import.csv')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({})
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base() + '/expenses/import.csv')
          .auth(f.ownerToken, { type: 'bearer' })
          .set('Content-Type', 'text/csv')
          .send('x'.repeat(262145))
      ).status,
    ).toBe(413);
  });
  it('validates receipt signatures/size/names and returns private attachment downloads with audit records', async () => {
    const e = await create(),
      path = base() + '/expenses/' + e.id + '/receipts',
      pdf = Buffer.from('%PDF-1.7\nSynthetic file');
    let r = await request(app)
      .post(path)
      .auth(f.ownerToken, { type: 'bearer' })
      .set('Content-Type', 'application/pdf')
      .set('X-Filename', 'receipt.pdf')
      .send(pdf);
    expect(r.status).toBe(201);
    const id = r.body.id;
    expect(r.body.sha256).toHaveLength(64);
    expect(r.body.data).toBeUndefined();
    r = await request(app).get(path).auth(f.viewerToken, { type: 'bearer' });
    expect(r.body.items).toHaveLength(1);
    r = await request(app)
      .get(path + '/' + id)
      .auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/octet-stream');
    expect(r.headers['content-disposition']).toContain('attachment');
    expect(r.body).toEqual(pdf);
    for (const [type, file] of [
      ['image/png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0])],
      ['image/jpeg', Buffer.from([255, 216, 255, 0])],
    ] as const) {
      expect(
        (
          await request(app)
            .post(path)
            .auth(f.ownerToken, { type: 'bearer' })
            .set('Content-Type', type)
            .set('X-Filename', 'synthetic.bin')
            .send(file)
        ).status,
      ).toBe(201);
    }
    for (const [filename, type, file] of [
      ['../bad.pdf', 'application/pdf', pdf],
      ['bad.png', 'image/png', pdf],
      ['bad.txt', 'text/plain', pdf],
      ['empty.pdf', 'application/pdf', Buffer.alloc(0)],
    ] as const)
      expect(
        (
          await request(app)
            .post(path)
            .auth(f.ownerToken, { type: 'bearer' })
            .set('Content-Type', type)
            .set('X-Filename', filename)
            .send(file)
        ).status,
      ).toBe(400);
    expect(
      (
        await request(app)
          .post(path)
          .auth(f.ownerToken, { type: 'bearer' })
          .set('Content-Type', 'application/pdf')
          .set('X-Filename', 'big.pdf')
          .send(Buffer.alloc(5242881))
      ).status,
    ).toBe(413);
    expect(
      (
        await request(app)
          .delete(path + '/' + id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(204);
    for (const method of ['get', 'delete'] as const)
      expect(
        (await endpoint(method, path + '/' + id).auth(f.ownerToken, { type: 'bearer' })).status,
      ).toBe(404);
    const audit = (
      await db.query(
        'SELECT action FROM audit_logs WHERE wedding_id=$1 AND entity_id=$2 ORDER BY created_at',
        [f.wedding, id],
      )
    ).rows;
    expect(audit.map((a) => a.action)).toEqual(['receipt.uploaded', 'receipt.deleted']);
  });
  it('enforces membership, viewer restrictions and foreign object boundaries on every finance route', async () => {
    const own = await create(),
      foreign = await service.create(f.other, f.outsider, {
        eventId: f.foreignEvent,
        description: 'Foreign',
        amountMinor: 100,
        category: 'hall',
      });
    const path = base() + '/expenses/' + own.id;
    const receipt = await service.uploadReceipt(
      f.other,
      f.outsider,
      String(foreign.id),
      { filename: 'foreign.pdf', mediaType: 'application/pdf' },
      Buffer.from('%PDF-'),
    );
    const payment = await service.pay(f.other, f.outsider, String(foreign.id), { amountMinor: 1 });
    const reads = [
      '/expenses',
      '/expenses/' + own.id,
      '/expenses/' + own.id + '/payments',
      '/expenses/' + own.id + '/receipts',
      '/expenses/' + own.id + '/receipts/' + receipt.id,
      '/expenses/export.csv',
      '/budgets',
      '/financial-summary',
    ];
    for (const suffix of reads)
      expect(
        (
          await request(app)
            .get(base() + suffix)
            .auth(f.outsiderToken, { type: 'bearer' })
        ).status,
      ).toBe(404);
    for (const token of [f.viewerToken, f.outsiderToken]) {
      const code = token === f.viewerToken ? 403 : 404;
      expect(
        (
          await request(app)
            .post(base() + '/expenses')
            .auth(token, { type: 'bearer' })
            .send(sample())
        ).status,
      ).toBe(code);
      expect(
        (await request(app).patch(path).auth(token, { type: 'bearer' }).send({ amountMinor: 1 }))
          .status,
      ).toBe(code);
      expect((await request(app).delete(path).auth(token, { type: 'bearer' })).status).toBe(code);
      expect(
        (
          await request(app)
            .post(path + '/payments')
            .auth(token, { type: 'bearer' })
            .send({ amountMinor: 1 })
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .delete(path + '/payments/' + payment.id)
            .auth(token, { type: 'bearer' })
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .put(base() + '/budgets/hall')
            .auth(token, { type: 'bearer' })
            .send({ amountMinor: 1 })
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .post(base() + '/expenses/import.csv')
            .auth(token, { type: 'bearer' })
            .set('Content-Type', 'text/csv')
            .send('a\nb')
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .post(path + '/receipts')
            .auth(token, { type: 'bearer' })
            .set('Content-Type', 'application/pdf')
            .set('X-Filename', 'x.pdf')
            .send(Buffer.from('%PDF-'))
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .delete(path + '/receipts/' + receipt.id)
            .auth(token, { type: 'bearer' })
        ).status,
      ).toBe(code);
    }
    const foreignPath = base() + '/expenses/' + foreign.id;
    for (const suffix of ['', '/payments', '/receipts'])
      expect(
        (
          await request(app)
            .get(foreignPath + suffix)
            .auth(f.ownerToken, { type: 'bearer' })
        ).status,
      ).toBe(404);
    expect(
      (
        await request(app)
          .patch(foreignPath)
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ description: 'Denied' })
      ).status,
    ).toBe(404);
    expect(
      (await request(app).delete(foreignPath).auth(f.ownerToken, { type: 'bearer' })).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(path + '/receipts/' + receipt.id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(path + '/receipts/' + receipt.id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(path + '/payments/' + payment.id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post('/api/weddings/' + f.other + '/expenses')
          .auth(f.ownerToken, { type: 'bearer' })
          .send(sample())
      ).status,
    ).toBe(404);
    expect((await request(app).get(base() + '/expenses')).status).toBe(401);
  });
});
