import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { AuthService } from './services/auth.js';
import { AuthorizationService } from './services/authorization.js';
import { CoreService } from './services/core.js';
import { ReminderService } from './services/reminders.js';
import { MockEmailSender } from './services/email.js';
import {
  MockProvider,
  MetaCloudProvider,
  ProviderError,
  createNotificationProvider,
} from './services/notification-provider.js';
import type { NotificationProvider } from './services/notification-provider.js';
import { hashPassword } from './services/passwords.js';
import { testConfig } from '../test/config.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('Reminder tests require an isolated *_test database');
const metaEnv = {
  META_ACCESS_TOKEN: 'synthetic-only-meta-access-token',
  META_PHONE_NUMBER_ID: '1234567890',
  META_GRAPH_VERSION: 'v26.0',
  META_APP_SECRET: randomBytes(32).toString('hex'),
  META_VERIFY_TOKEN: randomBytes(32).toString('hex'),
};
const input = {
  jobId: randomUUID(),
  phone: '+12025550101',
  guestName: 'Synthetic guest',
  eventName: 'Synthetic event',
  when: 'Synthetic time',
  venue: 'Synthetic venue',
  templateName: 'event_reminder',
  templateLanguage: 'en_US',
  templateVersion: '1',
};
describe('notification provider adapters', () => {
  it('defaults to mock, requires explicit Meta credentials and never needs an external account in tests', async () => {
    expect(createNotificationProvider(testConfig())).toBeInstanceOf(MockProvider);
    expect(() => testConfig({ NOTIFICATION_PROVIDER: 'meta' })).toThrow();
    expect(() => new MetaCloudProvider(testConfig())).toThrow();
    expect(
      createNotificationProvider(testConfig({ ...metaEnv, NOTIFICATION_PROVIDER: 'meta' })),
    ).toBeInstanceOf(MetaCloudProvider);
    expect(await new MockProvider().send(input)).toEqual({ messageId: 'mock:' + input.jobId });
  });
  it('uses a fixed HTTPS host, approved template parameters, bounded request time and sanitized provider errors', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ messages: [{ id: 'wamid.synthetic' }] }), { status: 200 }),
      );
    const provider = new MetaCloudProvider(testConfig(metaEnv), send);
    expect(await provider.send(input)).toEqual({ messageId: 'wamid.synthetic' });
    expect(send.mock.calls[0]![0]).toBe('https://graph.facebook.com/v26.0/1234567890/messages');
    const options = send.mock.calls[0]![1];
    expect(options.redirect).toBe('error');
    const body = JSON.parse(options.body);
    expect(body.to).toBe('12025550101');
    expect(body.type).toBe('template');
    expect(body.template.name).toBe(input.templateName);
    expect(body.biz_opaque_callback_data).toBe(input.jobId);
    for (const code of [400, 429, 500]) {
      send.mockResolvedValueOnce(new Response('sensitive provider body', { status: code }));
      await expect(provider.send(input)).rejects.toMatchObject({
        code: 'META_HTTP_' + code,
        retryable: code !== 400,
      });
    }
    send.mockRejectedValueOnce(new Error('synthetic secret'));
    await expect(provider.send(input)).rejects.toMatchObject({
      code: 'META_NETWORK',
      retryable: true,
    });
    for (const body of ['invalid', '{}', 'x'.repeat(65537)]) {
      send.mockResolvedValueOnce(new Response(body));
      await expect(provider.send(input)).rejects.toMatchObject({ code: 'META_RESPONSE' });
    }
    send.mockResolvedValueOnce(new Response(null));
    await expect(provider.send(input)).rejects.toMatchObject({ code: 'META_RESPONSE' });
  });
});
describe.skipIf(!testUrl)('durable consent-based reminders', () => {
  const db = createDatabase(testUrl!),
    config = testConfig({
      DATABASE_URL: testUrl,
      RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_MAX: '1000',
      ...metaEnv,
    });
  const access = new AuthorizationService(db),
    core = new CoreService(db, access, config),
    provider = new MockProvider(),
    service = new ReminderService(db, access, config, provider);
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
    guests: string[];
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
      reminders: service,
    });
  });
  beforeEach(async () => {
    await db.query('DELETE FROM reminders');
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
            name: 'Reminder wedding',
            weddingDate: '2099-06-01',
          })
        ).id,
      ),
      other = String(
        (
          await core.createWedding(users[2].id, {
            name: 'Other wedding',
            weddingDate: '2099-06-01',
          })
        ).id,
      );
    await db.query("INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'viewer')", [
      wedding,
      users[1].id,
    ]);
    const start = new Date(Date.now() + 14 * 86400000).toISOString();
    const event = String(
        (
          await core.create('events', wedding, users[0].id, {
            name: 'Synthetic celebration',
            startsAt: start,
            venue: 'Synthetic hall',
          })
        ).id,
      ),
      foreignEvent = String(
        (await core.create('events', other, users[2].id, { name: 'Other', startsAt: start })).id,
      );
    const guests = [];
    for (let i = 0; i < 3; i++) {
      const guest = String(
        (
          await core.create('guests', wedding, users[0].id, {
            name: 'Synthetic guest ' + i,
            phone: '+1202555010' + i,
            consent: i !== 1,
            consentSource: i === 1 ? null : 'Synthetic written consent',
          })
        ).id,
      );
      guests.push(guest);
      await core.assignGuest(wedding, users[0].id, event, guest, {
        rsvpStatus: i === 2 ? 'declined' : 'pending',
      });
    }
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
      guests,
    };
  });
  afterAll(() => db.end());
  const base = () => '/api/weddings/' + f.wedding;
  async function due(extra: Record<string, unknown> = {}) {
    const result = await service.create(f.wedding, f.owner, {
      eventId: f.event,
      scheduledAt: new Date(Date.now() + 60000).toISOString(),
      ...extra,
    });
    const id = String(result.items[0]!.id);
    await db.query("UPDATE reminders SET scheduled_at=now()-interval '1 second' WHERE id=$1", [id]);
    return id;
  }
  it('previews consent count and schedules defaults/offsets with correct lineage, validation and audit', async () => {
    let r = await request(app)
      .get(base() + '/events/' + f.event + '/reminder-preview')
      .auth(f.ownerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      eligibleGuests: 1,
      provider: 'mock',
      simulated: true,
      templateVersion: '1',
    });
    expect(r.text).not.toContain('+1202');
    r = await request(app)
      .post(base() + '/reminders')
      .auth(f.ownerToken, { type: 'bearer' })
      .send({ eventId: f.event });
    expect(r.status).toBe(201);
    expect(r.body.items).toHaveLength(3);
    const list = await request(app)
      .get(base() + '/reminders?direction=asc&eventId=' + f.event + '&status=pending&limit=1')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(3);
    expect(list.body.items).toHaveLength(1);
    expect((await service.list(f.wedding, f.owner, {})).total).toBe(3);
    for (const data of [
      { eventId: f.event, scheduledAt: new Date(0).toISOString() },
      { eventId: f.event, scheduledAt: new Date(Date.now() + 30 * 86400000).toISOString() },
      { eventId: f.event, offsetMinutes: [0] },
      { eventId: f.event, offsetMinutes: [1], scheduledAt: new Date().toISOString() },
      { eventId: f.event, provider: 'meta' },
    ])
      expect(
        (
          await request(app)
            .post(base() + '/reminders')
            .auth(f.ownerToken, { type: 'bearer' })
            .send(data)
        ).status,
      ).toBe(400);
    expect(
      (
        await request(app)
          .get(base() + '/reminders?search=unsupported')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base() + '/reminders')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ eventId: f.event, offsetMinutes: [10080] })
      ).status,
    ).toBe(409);
    expect(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM audit_logs WHERE wedding_id=$1 AND action='reminder.created'",
          [f.wedding],
        )
      ).rows[0]!.n,
    ).toBe(3);
  });
  it('persists mock sends only for consented, nondeclined event guests and survives repeated/overlapping ticks', async () => {
    const id = await due(),
      send = vi.spyOn(provider, 'send');
    await Promise.all([service.tick(), service.tick()]);
    await service.tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      phone: '+12025550100',
      templateName: 'event_reminder',
      templateVersion: '1',
    });
    const rows = (
      await db.query(
        'SELECT status,error_code,provider_message_id FROM notification_logs WHERE reminder_id=$1 ORDER BY status',
        [id],
      )
    ).rows;
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.status === 'sent')).toHaveLength(1);
    expect(rows.filter((r) => r.status === 'skipped')).toHaveLength(2);
    expect((await db.query('SELECT status FROM reminders WHERE id=$1', [id])).rows[0]!.status).toBe(
      'complete',
    );
    const response = await request(app)
      .get(base() + '/reminders/' + id + '/deliveries?status=sent&limit=1')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(1);
    expect(response.text).not.toContain('phone');
    expect(response.body.items[0].providerMessageId).toMatch(/^mock:/);
    expect(response.body.items[0].consentGivenAt).toEqual(expect.any(String));
    expect(response.body.items[0].consentSource).toBe('Synthetic written consent');
    expect(await service.tick()).toBe(false);
  });
  it('rechecks consent and assignments at dispatch after fanout, including cancellation', async () => {
    await core.update('guests', f.wedding, f.owner, f.guests[1]!, {
      consent: true,
      consentSource: 'New synthetic permission',
    });
    const id = await due();
    await service.tick();
    const pending = (
      await db.query<{ guest_id: string }>(
        "SELECT guest_id FROM notification_logs WHERE reminder_id=$1 AND status='pending'",
        [id],
      )
    ).rows[0]!;
    await core.update('guests', f.wedding, f.owner, pending.guest_id, { consent: false });
    await service.tick();
    expect(
      (
        await db.query(
          'SELECT status,error_code FROM notification_logs WHERE reminder_id=$1 AND guest_id=$2',
          [id, pending.guest_id],
        )
      ).rows[0],
    ).toMatchObject({ status: 'skipped', error_code: 'INELIGIBLE' });
    const another = await due();
    expect(
      (
        await request(app)
          .delete(base() + '/reminders/' + another)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .delete(base() + '/reminders/' + another)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect(
      (await db.query('SELECT status FROM reminders WHERE id=$1', [another])).rows[0]!.status,
    ).toBe('cancelled');
  });
  it('backs off transient failures and dead-letters the fifth attempt without exposing provider text', async () => {
    const send = vi.fn().mockRejectedValue(new ProviderError('META_HTTP_500', true)),
      failing = new ReminderService(db, access, config, { name: 'mock', send });
    const id = await due();
    for (let i = 1; i <= 5; i++) {
      await db.query(
        "UPDATE notification_logs SET next_attempt_at=now()-interval '1 second' WHERE reminder_id=$1",
        [id],
      );
      await failing.tick();
      const row = (
        await db.query(
          'SELECT status,attempt_count,error_code,next_attempt_at FROM notification_logs WHERE reminder_id=$1 AND guest_id=$2',
          [id, f.guests[0]],
        )
      ).rows[0]!;
      expect(row.status).toBe(i === 5 ? 'dead_letter' : 'failed');
      expect(row.attempt_count).toBe(i);
      expect(row.error_code).toBe('META_HTTP_500');
      expect(row.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
    }
    expect(send).toHaveBeenCalledTimes(5);
    expect((await db.query('SELECT status FROM reminders WHERE id=$1', [id])).rows[0]!.status).toBe(
      'dead_letter',
    );
  });
  it('recovers leases, skips removed creator access, and cancels events that have passed', async () => {
    let id = await due();
    await db.query(
      "UPDATE reminders SET status='processing',attempt_count=1,lease_token=$2,lease_until=now()-interval '1 second' WHERE id=$1",
      [id, randomUUID()],
    );
    await service.tick();
    expect(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM notification_logs WHERE reminder_id=$1 AND status='sent'",
          [id],
        )
      ).rows[0]!.n,
    ).toBe(1);
    await db.query('DELETE FROM reminders');
    id = await due();
    await db.query("UPDATE wedding_members SET role='owner' WHERE wedding_id=$1 AND user_id=$2", [
      f.wedding,
      f.viewer,
    ]);
    await access.setMemberRole(f.wedding, f.owner, f.owner, { role: 'viewer' });
    await service.tick();
    expect((await db.query('SELECT status FROM reminders WHERE id=$1', [id])).rows[0]!.status).toBe(
      'cancelled',
    );
    await access.setMemberRole(f.wedding, f.viewer, f.owner, { role: 'owner' });
    await db.query('DELETE FROM reminders');
    id = await due();
    await db.query("UPDATE events SET starts_at=now()-interval '1 minute' WHERE id=$1", [f.event]);
    await service.tick();
    expect((await db.query('SELECT status FROM reminders WHERE id=$1', [id])).rows[0]!.status).toBe(
      'cancelled',
    );
  });
  it('dead-letters exhausted notification leases and incompatible provider configurations', async () => {
    const id = await due();
    const failing = new ReminderService(db, access, config, {
      name: 'mock',
      send: vi.fn().mockRejectedValue(new ProviderError('TEMPORARY', true)),
    });
    await failing.tick();
    await db.query(
      "UPDATE notification_logs SET status='processing',attempt_count=5,lease_until=now()-interval '1 second' WHERE reminder_id=$1 AND guest_id=$2",
      [id, f.guests[0]],
    );
    await service.tick();
    expect(
      (
        await db.query(
          'SELECT status,error_code FROM notification_logs WHERE reminder_id=$1 AND guest_id=$2',
          [id, f.guests[0]],
        )
      ).rows[0],
    ).toMatchObject({ status: 'dead_letter', error_code: 'LEASE_EXHAUSTED' });
    await db.query('DELETE FROM reminders');
    const changed = await due(),
      different: NotificationProvider = { name: 'meta', send: vi.fn() };
    await new ReminderService(db, access, config, different).tick();
    expect(
      (
        await db.query(
          'SELECT status,error_code FROM notification_logs WHERE reminder_id=$1 AND guest_id=$2',
          [changed, f.guests[0]],
        )
      ).rows[0],
    ).toMatchObject({ status: 'dead_letter', error_code: 'CONFIG_CHANGED' });
    expect(different.send).not.toHaveBeenCalled();
  });
  it('verifies webhook signatures over raw bytes, deduplicates updates and prevents status regression', async () => {
    const id = await due();
    await service.tick();
    const log = (
      await db.query(
        "UPDATE notification_logs SET provider='meta',provider_message_id='wamid.'||id::text WHERE reminder_id=$1 AND status='sent' RETURNING id,provider_message_id",
        [id],
      )
    ).rows[0]!;
    const payload = (status: string, phone = config.metaPhoneNumberId) =>
      Buffer.from(
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                {
                  field: 'messages',
                  value: {
                    metadata: { phone_number_id: phone },
                    statuses: [
                      {
                        id: log.provider_message_id,
                        status,
                        timestamp: '1797080000',
                        recipient_id: 'do-not-store-this-phone',
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      );
    const signed = (raw: Buffer) =>
      'sha256=' + createHmac('sha256', config.metaAppSecret!).update(raw).digest('hex');
    expect(
      (
        await request(app).get(
          '/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=' +
            config.metaVerifyToken +
            '&hub.challenge=12345',
        )
      ).text,
    ).toBe('12345');
    expect(
      (
        await request(app).get(
          '/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1',
        )
      ).status,
    ).toBe(403);
    const raw = payload('delivered');
    expect(
      (
        await request(app)
          .post('/api/webhooks/meta')
          .set('Content-Type', 'application/json')
          .set('X-Hub-Signature-256', 'sha256=' + '0'.repeat(64))
          .send(raw.toString('utf8'))
      ).status,
    ).toBe(403);
    for (const status of ['delivered', 'delivered', 'sent', 'read', 'failed']) {
      const body = payload(status);
      await service.webhook(body, signed(body));
    }
    expect(
      (await db.query('SELECT status FROM notification_logs WHERE id=$1', [log.id])).rows[0]!
        .status,
    ).toBe('read');
    expect(
      (
        await db.query('SELECT count(*)::int AS n FROM webhook_receipts WHERE notification_id=$1', [
          log.id,
        ])
      ).rows[0]!.n,
    ).toBe(4);
    const body = payload('delivered', '9999999999');
    await service.webhook(body, signed(body));
    const invalid = Buffer.from('{invalid');
    await expect(service.webhook(invalid, signed(invalid))).rejects.toMatchObject({
      code: 'INVALID_JSON',
    });
    await expect(service.webhook(raw, undefined)).rejects.toMatchObject({ code: 'WEBHOOK_DENIED' });
    const success = await request(app)
      .post('/api/webhooks/meta')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', signed(raw))
      .send(raw.toString('utf8'));
    expect(success.status).toBe(200);
  });
  it('denies foreign reads/writes and viewer scheduling/cancellation, and validates every protected route', async () => {
    const id = await due();
    for (const token of [f.viewerToken, f.outsiderToken]) {
      const code = token === f.viewerToken ? 403 : 404;
      expect(
        (
          await request(app)
            .post(base() + '/reminders')
            .auth(token, { type: 'bearer' })
            .send({ eventId: f.event })
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .delete(base() + '/reminders/' + id)
            .auth(token, { type: 'bearer' })
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .get(base() + '/events/' + f.event + '/reminder-preview')
            .auth(token, { type: 'bearer' })
        ).status,
      ).toBe(code);
    }
    for (const path of ['/reminders', '/reminders/' + id + '/deliveries'])
      expect(
        (
          await request(app)
            .get(base() + path)
            .auth(f.outsiderToken, { type: 'bearer' })
        ).status,
      ).toBe(404);
    expect((await request(app).get(base() + '/reminders')).status).toBe(401);
    expect(
      (
        await request(app)
          .post(base() + '/reminders')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ eventId: f.foreignEvent })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(base() + '/reminders/' + randomUUID() + '/deliveries')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(base() + '/reminders/' + id + '/deliveries?limit=101')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
  });
});
