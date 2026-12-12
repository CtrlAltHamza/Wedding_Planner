import { randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { AuthService } from './services/auth.js';
import { AuthorizationService } from './services/authorization.js';
import { CoreService } from './services/core.js';
import { ExpenseService } from './services/expenses.js';
import { ReportService } from './services/reports.js';
import { renderReport } from './services/report-renderer.js';
import { MockEmailSender } from './services/email.js';
import { hashPassword } from './services/passwords.js';
import { testConfig } from '../test/config.js';
import { ApiError } from './errors.js';
import { parseCsv } from './csv.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('Report tests require an isolated *_test database');
describe('report rendering bounds', () => {
  it('embeds a Unicode font, produces a complete PDF and escapes CSV formula cells', async () => {
    const data = {
      title: 'Synthetic wedding',
      subtitle: 'Synthetic report',
      headers: ['Guest'],
      rows: [['محمد حمزہ'], ['=SUM(1,2)']],
    };
    const pdf = await renderReport(data, 'pdf'),
      text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/FontDescriptor');
    expect(text).toContain('/ToUnicode');
    const decoded: string[] = [];
    const pattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    for (const match of text.matchAll(pattern)) {
      try {
        decoded.push(inflateSync(Buffer.from(match[1]!, 'latin1')).toString('utf8'));
      } catch {
        /* Font streams need not be text. */
      }
    }
    expect(decoded.some((value) => value.includes('0645'))).toBe(true);
    const csv = await renderReport(data, 'csv');
    expect(parseCsv(csv)[2]![0]).toBe("'=SUM(1,2)");
  });
  it('rejects too many records and oversized output before publishing', async () => {
    await expect(
      renderReport(
        {
          title: 'Bounded',
          subtitle: '',
          headers: ['A'],
          rows: Array.from({ length: 2001 }, () => ['x']),
        },
        'csv',
      ),
    ).rejects.toMatchObject({ code: 'REPORT_LIMIT' });
    await expect(
      renderReport(
        { title: 'Bounded', subtitle: '', headers: ['A'], rows: [['x'.repeat(10485760)]] },
        'csv',
      ),
    ).rejects.toMatchObject({ code: 'REPORT_LIMIT' });
    const empty = await renderReport(
      { title: 'Empty', subtitle: 'No data', headers: ['A'], rows: [] },
      'pdf',
    );
    expect(empty.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
describe.skipIf(!testUrl)('encrypted queued reports and expiring authenticated downloads', () => {
  const db = createDatabase(testUrl!),
    config = testConfig({
      DATABASE_URL: testUrl,
      RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_MAX: '1000',
    });
  const access = new AuthorizationService(db),
    core = new CoreService(db, access, config),
    expenses = new ExpenseService(access),
    reports = new ReportService(db, access, config);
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
      reports,
    });
  });
  beforeEach(async () => {
    await db.query('DELETE FROM report_jobs');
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
            name: 'Synthetic wedding',
            weddingDate: '2099-06-01',
            totalBudgetMinor: 1000,
          })
        ).id,
      ),
      other = String(
        (await core.createWedding(users[2].id, { name: 'Other', weddingDate: '2099-06-01' })).id,
      );
    await db.query("INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'viewer')", [
      wedding,
      users[1].id,
    ]);
    const event = String(
        (
          await core.create('events', wedding, users[0].id, {
            name: 'Synthetic event',
            startsAt: '2099-06-01T12:00:00Z',
            venue: 'Synthetic hall',
          })
        ).id,
      ),
      foreignEvent = String(
        (
          await core.create('events', other, users[2].id, {
            name: 'Other event',
            startsAt: '2099-06-01T12:00:00Z',
          })
        ).id,
      );
    const guest = String(
      (
        await core.create('guests', wedding, users[0].id, {
          name: 'محمد حمزہ',
          phone: '+12025550100',
        })
      ).id,
    );
    await core.assignGuest(wedding, users[0].id, event, guest, { rsvpStatus: 'accepted' });
    await expenses.setBudget(wedding, users[0].id, 'hall', { amountMinor: 700 });
    const expense = await expenses.create(wedding, users[0].id, {
      eventId: event,
      description: 'Synthetic hall',
      amountMinor: 500,
      category: 'hall',
    });
    await expenses.pay(wedding, users[0].id, String(expense.id), { amountMinor: 200 });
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
  const base = () => '/api/weddings/' + f.wedding + '/reports';
  const query = (url: string) =>
    Object.fromEntries(new URL(url, 'https://example.test').searchParams);
  it('queues and generates all three report kinds in PDF and CSV with encrypted storage and audit', async () => {
    for (const kind of ['budget', 'guests', 'event'] as const)
      for (const format of ['pdf', 'csv'] as const) {
        const created = await request(app)
          .post(base())
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ kind, format, eventId: f.event });
        expect(created.status).toBe(202);
        const id = created.body.id;
        expect((await reports.status(f.wedding, f.owner, id)).downloadUrl).toBeUndefined();
        expect(await reports.tick()).toBe(true);
        const status = await reports.status(f.wedding, f.owner, id);
        expect(status.status).toBe('ready');
        expect(status.downloadUrl).toContain('/download?');
        const file = await request(app)
          .get(status.downloadUrl!)
          .auth(f.ownerToken, { type: 'bearer' });
        expect(file.status).toBe(200);
        expect(file.headers['content-disposition']).toContain('attachment');
        const stored = (
          await db.query<{ output: Buffer }>('SELECT output FROM report_jobs WHERE id=$1', [id])
        ).rows[0]!.output;
        expect(stored[0]).toBe(1);
        expect(stored.includes(Buffer.from('+12025550100'))).toBe(false);
        expect(stored.subarray(0, 5).toString()).not.toBe('%PDF-');
        const downloaded = await reports.download(
          f.wedding,
          f.owner,
          id,
          query(status.downloadUrl!),
        );
        if (format === 'pdf') expect(downloaded.data.subarray(0, 5).toString()).toBe('%PDF-');
        else {
          const csv = parseCsv(downloaded.data);
          expect(csv.length).toBeGreaterThan(1);
          if (kind === 'guests') {
            expect(csv[1]![0]).toBe('محمد حمزہ');
            expect(csv[1]![1]).toBe("'+12025550100");
          }
          if (kind === 'budget') {
            const hall = csv.find((r) => r[0] === 'hall')!;
            expect(hall.slice(1)).toEqual(['700', '500', '200', '300']);
          }
          if (kind === 'event') expect(csv[1]![0]).toBe('Synthetic event');
        }
      }
    expect(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM audit_logs WHERE wedding_id=$1 AND action='report.generated'",
          [f.wedding],
        )
      ).rows[0]!.n,
    ).toBe(6);
    expect(await reports.tick()).toBe(false);
  }, 15000);
  it('enforces current membership, requester binding, signed expiry and integrity on every download', async () => {
    const created = await reports.create(f.wedding, f.owner, { kind: 'guests', format: 'csv' }),
      id = String(created.id);
    await reports.tick();
    const status = await reports.status(f.wedding, f.owner, id),
      url = status.downloadUrl!,
      params = query(url);
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).auth(f.outsiderToken, { type: 'bearer' })).status).toBe(
      404,
    );
    expect((await request(app).get(url).auth(f.viewerToken, { type: 'bearer' })).status).toBe(404);
    expect(
      (
        await request(app)
          .get(base() + '/' + id)
          .auth(f.viewerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    await expect(
      reports.download(f.wedding, f.owner, id, { ...params, signature: '0'.repeat(64) }),
    ).rejects.toMatchObject({ code: 'LINK_INVALID' });
    await expect(
      reports.download(f.wedding, f.owner, id, { ...params, expires: '1' }),
    ).rejects.toMatchObject({ code: 'LINK_EXPIRED' });
    await expect(
      reports.download(f.wedding, f.owner, id, {
        ...params,
        expires: String(Math.floor(Date.now() / 1000) + 301),
      }),
    ).rejects.toMatchObject({ code: 'LINK_EXPIRED' });
    await db.query(
      'UPDATE report_jobs SET output=set_byte(output,30,get_byte(output,30)#1) WHERE id=$1',
      [id],
    );
    await expect(reports.download(f.wedding, f.owner, id, params)).rejects.toThrow();
    await access.removeMember(f.wedding, f.owner, f.viewer);
    expect((await request(app).get(base()).auth(f.viewerToken, { type: 'bearer' })).status).toBe(
      404,
    );
  });
  it('expires stored outputs, removes private bytes and stops publishing links', async () => {
    const created = await reports.create(f.wedding, f.owner, { kind: 'budget', format: 'csv' }),
      id = String(created.id);
    await reports.tick();
    const status = await reports.status(f.wedding, f.owner, id),
      params = query(status.downloadUrl!);
    await db.query("UPDATE report_jobs SET expires_at=now()-interval '1 second' WHERE id=$1", [id]);
    await expect(reports.download(f.wedding, f.owner, id, params)).rejects.toMatchObject({
      status: 404,
    });
    expect((await reports.status(f.wedding, f.owner, id)).downloadUrl).toBeUndefined();
    await reports.tick();
    expect(
      (await db.query('SELECT output,status,error_code FROM report_jobs WHERE id=$1', [id]))
        .rows[0],
    ).toMatchObject({ output: null, status: 'failed', error_code: 'EXPIRED' });
  });
  it('supports own-job pagination, viewer exports and rejects invalid input, foreign events and excessive active jobs', async () => {
    for (let i = 0; i < 5; i++)
      await reports.create(f.wedding, f.owner, { kind: 'event', format: 'csv' });
    expect(
      (
        await request(app)
          .post(base())
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ kind: 'event', format: 'csv' })
      ).status,
    ).toBe(429);
    const page = await request(app)
      .get(base() + '?status=pending&limit=2&offset=1')
      .auth(f.ownerToken, { type: 'bearer' });
    expect(page.status).toBe(200);
    expect(page.body.total).toBe(5);
    expect(page.body.items).toHaveLength(2);
    expect(page.text).not.toContain('output');
    expect(
      (await request(app).get(base()).auth(f.viewerToken, { type: 'bearer' })).body.total,
    ).toBe(0);
    expect(
      (
        await request(app)
          .post(base())
          .auth(f.viewerToken, { type: 'bearer' })
          .send({ kind: 'guests', format: 'csv' })
      ).status,
    ).toBe(202);
    for (const data of [
      { kind: 'unknown', format: 'csv' },
      { kind: 'budget', format: 'html' },
      { kind: 'budget', format: 'csv', requestedBy: f.outsider },
      { kind: 'budget', format: 'csv', eventId: f.foreignEvent },
    ])
      expect(
        (await request(app).post(base()).auth(f.ownerToken, { type: 'bearer' }).send(data)).status,
      ).toBe(400);
    for (const suffix of ['', '/' + randomUUID()])
      expect(
        (
          await request(app)
            .get(base() + suffix)
            .auth(f.outsiderToken, { type: 'bearer' })
        ).status,
      ).toBe(404);
    expect(
      (
        await request(app)
          .post(base())
          .auth(f.outsiderToken, { type: 'bearer' })
          .send({ kind: 'budget', format: 'csv' })
      ).status,
    ).toBe(404);
  });
  it('recovers abandoned leases, retries renderer failures and stops after five attempts', async () => {
    const render = vi.fn().mockRejectedValue(new Error('Synthetic internal details')),
      failing = new ReportService(db, access, config, render);
    const created = await reports.create(f.wedding, f.owner, { kind: 'budget', format: 'csv' }),
      id = String(created.id);
    for (let i = 1; i <= 5; i++) {
      await db.query("UPDATE report_jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [
        id,
      ]);
      await failing.tick();
      const row = (
        await db.query('SELECT status,error_code,attempt_count FROM report_jobs WHERE id=$1', [id])
      ).rows[0]!;
      expect(row.status).toBe(i === 5 ? 'failed' : 'processing');
      expect(row.attempt_count).toBe(i);
      expect(row.error_code).toBe('GENERATION_FAILED');
    }
    expect(render).toHaveBeenCalledTimes(5);
    await db.query(
      "UPDATE report_jobs SET status='processing',lease_until=now()-interval '1 second' WHERE id=$1",
      [id],
    );
    expect(await failing.tick()).toBe(false);
    expect(
      (await db.query('SELECT error_code FROM report_jobs WHERE id=$1', [id])).rows[0]!.error_code,
    ).toBe('LEASE_EXHAUSTED');
  });
  it('fails safely on access revocation/size limits and generates a queued report once across workers', async () => {
    const created = await reports.create(f.wedding, f.viewer, { kind: 'guests', format: 'csv' }),
      id = String(created.id);
    await access.removeMember(f.wedding, f.owner, f.viewer);
    await reports.tick();
    expect(
      (await db.query('SELECT status,output FROM report_jobs WHERE id=$1', [id])).rows[0],
    ).toMatchObject({ status: 'failed', output: null });
    const limited = new ReportService(db, access, config, async () => {
      throw new ApiError(409, 'REPORT_LIMIT', 'Synthetic limit');
    });
    const capped = await reports.create(f.wedding, f.owner, { kind: 'budget', format: 'csv' });
    await limited.tick();
    expect(
      (await db.query('SELECT error_code FROM report_jobs WHERE id=$1', [capped.id])).rows[0]!
        .error_code,
    ).toBe('REPORT_LIMIT');
    const next = await reports.create(f.wedding, f.owner, { kind: 'budget', format: 'csv' });
    const results = await Promise.all([reports.tick(), reports.tick()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await reports.status(f.wedding, f.owner, String(next.id))).status).toBe('ready');
  });
});
