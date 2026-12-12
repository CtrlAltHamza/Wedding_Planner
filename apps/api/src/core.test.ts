import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { AuthService } from './services/auth.js';
import { AuthorizationService } from './services/authorization.js';
import { CoreService } from './services/core.js';
import type { Collection } from './services/core.js';
import { MockEmailSender } from './services/email.js';
import { hashPassword } from './services/passwords.js';
import { testConfig } from '../test/config.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('Core tests require an isolated *_test database');
const samples: Record<Collection, Record<string, unknown>> = {
  events: {
    name: 'Mehndi',
    type: 'mehndi',
    startsAt: '2027-06-01T18:00:00+05:00',
    endsAt: '2027-06-01T22:00:00+05:00',
    timezone: 'Asia/Karachi',
    venue: 'Synthetic hall',
    address: 'Synthetic address',
  },
  guests: {
    name: 'Synthetic guest',
    phone: '+12025550101',
    consent: true,
    consentSource: 'Synthetic written opt-in',
  },
  tasks: { title: 'Book the hall' },
  vendors: {
    name: 'Synthetic caterer',
    category: 'food',
    phone: '+12025550102',
    email: 'vendor@example.test',
    notes: 'Synthetic vendor',
  },
};
describe.skipIf(!testUrl)('core domain API boundaries', () => {
  const db = createDatabase(testUrl!),
    config = testConfig({
      DATABASE_URL: testUrl,
      RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_MAX: '1000',
    });
  const access = new AuthorizationService(db),
    core = new CoreService(db, access, config);
  let auth: AuthService, app: ReturnType<typeof createApp>, hash: string;
  let f: {
    owner: string;
    viewer: string;
    outsider: string;
    wedding: string;
    other: string;
    ownerToken: string;
    viewerToken: string;
    outsiderToken: string;
    ownerEmail: string;
    outsiderEmail: string;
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
      (await core.createWedding(users[0].id, { name: 'Wedding A', weddingDate: '2027-06-01' })).id,
    );
    const other = String(
      (await core.createWedding(users[2].id, { name: 'Wedding B', weddingDate: '2027-07-01' })).id,
    );
    await db.query("INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'viewer')", [
      wedding,
      users[1].id,
    ]);
    const sessions = await Promise.all(users.map((u) => auth.login({ email: u.email, password })));
    f = {
      owner: users[0].id,
      viewer: users[1].id,
      outsider: users[2].id,
      wedding,
      other,
      ownerToken: sessions[0]!.accessToken,
      viewerToken: sessions[1]!.accessToken,
      outsiderToken: sessions[2]!.accessToken,
      ownerEmail: users[0].email,
      outsiderEmail: users[2].email,
    };
  });
  afterAll(() => db.end());
  const base = () => '/api/weddings/' + f.wedding;
  it('aggregates every guest beyond a table page and protects dashboard counts', async () => {
    for (let i = 0; i < 101; i++)
      await core.create('guests', f.wedding, f.owner, {
        name: 'Synthetic guest ' + i,
        phone: '+' + String(19995550000 + i),
        partySize: 2,
        rsvpStatus: i === 0 ? 'accepted' : 'pending',
      });
    await core.create('tasks', f.wedding, f.owner, { title: 'Synthetic task', status: 'done' });
    await core.create('vendors', f.wedding, f.owner, {
      name: 'Synthetic vendor',
      category: 'other',
    });
    const response = await request(app)
      .get('/api/weddings/' + f.wedding + '/dashboard')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(response.status).toBe(200);
    expect(response.body.guests).toMatchObject({ total: 101, people: 202, consented: 0 });
    expect(response.body.tasks).toMatchObject({ total: 1, done: 1 });
    expect(response.body.vendors.total).toBe(1);
    expect(
      (
        await request(app)
          .get(base() + '/dashboard')
          .auth(f.outsiderToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
  });
  it('generates OpenAPI inputs from shared schemas and exposes correct path parameters', async () => {
    const r = await request(app).get('/api/openapi.json');
    expect(r.status).toBe(200);
    expect(r.body.openapi).toBe('3.1.0');
    expect(r.body.components.schemas.GuestCreate.properties.phone.pattern).toContain('[1-9]');
    expect(r.body.components.schemas.WeddingCreate.properties.totalBudgetMinor.type).toBe(
      'integer',
    );
    expect(
      r.body.paths['/weddings/{weddingId}/events/{id}'].get.parameters.map(
        (p: { name: string }) => p.name,
      ),
    ).toEqual(['weddingId', 'id']);
    expect(r.body.components.schemas.Signup.additionalProperties).toBe(false);
  });
  it('creates/list/reads/updates weddings with owner membership and validates filters', async () => {
    let r = await request(app)
      .post('/api/weddings')
      .auth(f.ownerToken, { type: 'bearer' })
      .send({ name: 'Z wedding', weddingDate: '2027-08-01', totalBudgetMinor: 50000 });
    expect(r.status).toBe(201);
    expect(r.body.weddingDate).toBe('2027-08-01');
    expect(r.body).toMatchObject({ role: 'owner', currency: 'PKR', totalBudgetMinor: 50000 });
    r = await request(app)
      .get('/api/weddings?sort=name&direction=asc&search=Wedding&limit=1&offset=0')
      .auth(f.ownerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0].name).toBe('Wedding A');
    r = await request(app).get(base()).auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('viewer');
    r = await request(app).patch(base()).auth(f.ownerToken, { type: 'bearer' }).send({
      name: 'Updated wedding',
      weddingDate: '2027-06-02',
      timezone: 'UTC',
      totalBudgetMinor: 10,
      currency: 'USD',
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'Updated wedding', currency: 'USD', timezone: 'UTC' });
    for (const query of ['sort=startsAt', 'status=done', 'limit=101', 'limit=1.5', 'unknown=true'])
      expect(
        (
          await request(app)
            .get('/api/weddings?' + query)
            .auth(f.ownerToken, { type: 'bearer' })
        ).status,
      ).toBe(400);
  });
  it('rejects invalid dates/time zones/floating money and forbidden wedding changes', async () => {
    for (const d of [
      { name: 'Bad', weddingDate: '2027-02-30' },
      { name: 'Bad', weddingDate: '2027-06-01', timezone: 'Made/Up' },
      { name: 'Bad', weddingDate: '2027-06-01', totalBudgetMinor: 1.5 },
      { name: 'Bad', weddingDate: '2027-06-01', createdBy: f.outsider },
    ])
      expect(
        (await request(app).post('/api/weddings').auth(f.ownerToken, { type: 'bearer' }).send(d))
          .status,
      ).toBe(400);
    expect(
      (
        await request(app)
          .patch(base())
          .auth(f.viewerToken, { type: 'bearer' })
          .send({ name: 'Denied' })
      ).status,
    ).toBe(403);
    expect(
      (await request(app).patch(base()).auth(f.ownerToken, { type: 'bearer' }).send({})).status,
    ).toBe(400);
    expect((await request(app).get(base()).auth(f.outsiderToken, { type: 'bearer' })).status).toBe(
      404,
    );
    expect((await request(app).delete(base()).auth(f.viewerToken, { type: 'bearer' })).status).toBe(
      403,
    );
    expect((await request(app).post('/api/weddings').send({})).status).toBe(401);
  });
  for (const kind of ['events', 'guests', 'tasks', 'vendors'] as Collection[]) {
    it(
      'implements audited ' + kind + ' CRUD, pagination, search and strict validation',
      async () => {
        const path = base() + '/' + kind;
        let r = await request(app)
          .post(path)
          .auth(f.ownerToken, { type: 'bearer' })
          .send(samples[kind]);
        expect(r.status).toBe(201);
        const id = r.body.id;
        expect(r.body.weddingId).toBe(f.wedding);
        expect(r.body.phoneCiphertext).toBeUndefined();
        expect(r.body.phoneHash).toBeUndefined();
        r = await request(app)
          .get(path + '/' + id)
          .auth(f.viewerToken, { type: 'bearer' });
        expect(r.status).toBe(200);
        const field = kind === 'tasks' ? 'title' : 'name';
        r = await request(app)
          .patch(path + '/' + id)
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ [field]: 'Updated record' });
        expect(r.status).toBe(200);
        expect(r.body[field]).toBe('Updated record');
        r = await request(app)
          .get(path + '?search=Updated&sort=name&direction=asc&limit=1')
          .auth(f.viewerToken, { type: 'bearer' });
        expect(r.status).toBe(200);
        expect(r.body.total).toBe(1);
        expect(r.body.items).toHaveLength(1);
        r = await request(app)
          .get(path + '?search=' + encodeURIComponent("' OR 1=1 --"))
          .auth(f.ownerToken, { type: 'bearer' });
        expect(r.status).toBe(200);
        expect(r.body.total).toBe(0);
        expect(
          (
            await request(app)
              .get(path + '?sort=dueAt' + (kind === 'tasks' ? '&status=done' : ''))
              .auth(f.ownerToken, { type: 'bearer' })
          ).status,
        ).toBe(kind === 'tasks' ? 200 : 400);
        if (kind !== 'events')
          expect(
            (
              await request(app)
                .get(
                  path +
                    '?status=' +
                    (kind === 'guests' ? 'accepted' : kind === 'vendors' ? 'food' : 'todo'),
                )
                .auth(f.ownerToken, { type: 'bearer' })
            ).status,
          ).toBe(200);
        expect(
          (
            await request(app)
              .get(path + '?status=unsupported')
              .auth(f.ownerToken, { type: 'bearer' })
          ).status,
        ).toBe(400);
        for (const body of [
          {},
          { [field]: '', injected: true },
          { [field]: 'Name', weddingId: f.other },
        ])
          expect(
            (
              await request(app)
                .patch(path + '/' + id)
                .auth(f.ownerToken, { type: 'bearer' })
                .send(body)
            ).status,
          ).toBe(400);
        r = await request(app)
          .delete(path + '/' + id)
          .auth(f.ownerToken, { type: 'bearer' });
        expect(r.status).toBe(204);
        expect(
          (
            await request(app)
              .get(path + '/' + id)
              .auth(f.ownerToken, { type: 'bearer' })
          ).status,
        ).toBe(404);
        expect(
          (
            await request(app)
              .patch(path + '/' + id)
              .auth(f.ownerToken, { type: 'bearer' })
              .send({ [field]: 'Gone' })
          ).status,
        ).toBe(404);
        expect(
          (
            await request(app)
              .delete(path + '/' + id)
              .auth(f.ownerToken, { type: 'bearer' })
          ).status,
        ).toBe(404);
        const audits = (
          await db.query(
            'SELECT action,metadata FROM audit_logs WHERE wedding_id=$1 AND entity_id=$2 ORDER BY created_at',
            [f.wedding, id],
          )
        ).rows;
        expect(audits.map((a) => a.action)).toEqual([
          kind + '.created',
          kind + '.updated',
          kind + '.deleted',
        ]);
        expect(audits.every((a) => JSON.stringify(a.metadata) === '{}')).toBe(true);
      },
    );
    it('blocks IDOR and viewer writes for every ' + kind + ' route', async () => {
      const own = await core.create(kind, f.wedding, f.owner, samples[kind]);
      const foreign = await core.create(kind, f.other, f.outsider, samples[kind]);
      const path = base() + '/' + kind,
        edit = kind === 'tasks' ? { title: 'Denied' } : { name: 'Denied' };
      expect((await request(app).get(path).auth(f.outsiderToken, { type: 'bearer' })).status).toBe(
        404,
      );
      expect(
        (
          await request(app)
            .get(path + '/' + foreign.id)
            .auth(f.ownerToken, { type: 'bearer' })
        ).status,
      ).toBe(404);
      for (const token of [f.viewerToken, f.outsiderToken]) {
        const code = token === f.viewerToken ? 403 : 404;
        expect(
          (await request(app).post(path).auth(token, { type: 'bearer' }).send(samples[kind]))
            .status,
        ).toBe(code);
        expect(
          (
            await request(app)
              .patch(path + '/' + own.id)
              .auth(token, { type: 'bearer' })
              .send(edit)
          ).status,
        ).toBe(code);
        expect(
          (
            await request(app)
              .delete(path + '/' + own.id)
              .auth(token, { type: 'bearer' })
          ).status,
        ).toBe(code);
      }
      expect(
        (
          await request(app)
            .patch(path + '/' + foreign.id)
            .auth(f.ownerToken, { type: 'bearer' })
            .send(edit)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .delete(path + '/' + foreign.id)
            .auth(f.ownerToken, { type: 'bearer' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(path + '/invalid')
            .auth(f.ownerToken, { type: 'bearer' })
        ).status,
      ).toBe(400);
    });
  }
  it('preserves instants and checks end/start ordering across partial updates', async () => {
    const event = await core.create('events', f.wedding, f.owner, samples.events);
    expect((event.startsAt as Date).toISOString()).toBe('2027-06-01T13:00:00.000Z');
    expect(
      (
        await request(app)
          .patch(base() + '/events/' + event.id)
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ startsAt: '2027-06-02T13:00:00Z' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base() + '/events')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ name: 'Invalid', startsAt: '2027-06-01T12:00:00' })
      ).status,
    ).toBe(400);
    const noEnd = await core.create('events', f.wedding, f.owner, {
      name: 'No end',
      startsAt: '2027-07-01T12:00:00Z',
    });
    expect(
      (await core.update('events', f.wedding, f.owner, String(noEnd.id), { venue: 'Hall' })).venue,
    ).toBe('Hall');
  });
  it('encrypts phone data, records/revokes consent, and clears consent after a phone change', async () => {
    let g = await core.create('guests', f.wedding, f.owner, samples.guests);
    expect(g.phone).toBe(samples.guests.phone);
    expect(g.consentGivenAt).toBeInstanceOf(Date);
    const stored = (
      await db.query('SELECT phone_ciphertext,phone_hash FROM guests WHERE id=$1', [g.id])
    ).rows[0]!;
    expect(stored.phone_ciphertext).not.toContain(samples.guests.phone);
    expect(stored.phone_hash).toHaveLength(64);
    g = await core.update('guests', f.wedding, f.owner, String(g.id), { phone: '+12025550103' });
    expect(g.consentGivenAt).toBeNull();
    expect(g.consentSource).toBeNull();
    g = await core.update('guests', f.wedding, f.owner, String(g.id), {
      consent: true,
      consentSource: 'New synthetic written permission',
    });
    expect(g.consentGivenAt).toBeInstanceOf(Date);
    for (const data of [
      { consent: true },
      { consentSource: 'Unbound evidence' },
      { phone: '03001234567' },
      { partySize: 21 },
    ])
      expect(
        (
          await request(app)
            .patch(base() + '/guests/' + g.id)
            .auth(f.ownerToken, { type: 'bearer' })
            .send(data)
        ).status,
      ).toBe(400);
    g = await core.update('guests', f.wedding, f.owner, String(g.id), { consent: false });
    expect(g.consentGivenAt).toBeNull();
    expect(
      (
        await request(app)
          .post(base() + '/guests')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ name: 'Duplicate', phone: '+12025550103' })
      ).status,
    ).toBe(409);
    const plain = await core.create('guests', f.wedding, f.owner, {
      name: 'No permission',
      phone: '+12025550104',
    });
    expect(plain.consentGivenAt).toBeNull();
    let vendor = await core.create('vendors', f.wedding, f.owner, {
      name: 'Without phone',
      category: 'other',
    });
    expect(vendor.phone).toBeNull();
    vendor = await core.update('vendors', f.wedding, f.owner, String(vendor.id), {
      phone: '+12025550105',
    });
    expect(vendor.phone).toBe('+12025550105');
    expect(
      (await core.update('vendors', f.wedding, f.owner, String(vendor.id), { phone: null })).phone,
    ).toBeNull();
  });
  it('assigns event guests with scoped RSVP, filtering and audit; denies foreign associations', async () => {
    const e = await core.create('events', f.wedding, f.owner, samples.events),
      g = await core.create('guests', f.wedding, f.owner, samples.guests);
    const foreign = await core.create('guests', f.other, f.outsider, samples.guests),
      foreignEvent = await core.create('events', f.other, f.outsider, samples.events);
    const path = base() + '/events/' + e.id + '/guests';
    let r = await request(app)
      .put(path + '/' + g.id)
      .auth(f.ownerToken, { type: 'bearer' })
      .send({});
    expect(r.status).toBe(200);
    r = await request(app)
      .put(path + '/' + g.id)
      .auth(f.ownerToken, { type: 'bearer' })
      .send({ rsvpStatus: 'accepted' });
    expect(r.body.rsvpStatus).toBe('accepted');
    r = await request(app)
      .get(path + '?status=accepted&sort=name&direction=asc')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.items[0].eventRsvpStatus).toBe('accepted');
    expect((await request(app).get(path).auth(f.ownerToken, { type: 'bearer' })).body.total).toBe(
      1,
    );
    expect(
      (
        await request(app)
          .get(path + '?sort=startsAt')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get(path + '?status=invalid')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get(base() + '/events/' + foreignEvent.id + '/guests')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .put(path + '/' + foreign.id)
          .auth(f.ownerToken, { type: 'bearer' })
          .send({})
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .put(path + '/' + g.id)
          .auth(f.viewerToken, { type: 'bearer' })
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(path + '/' + g.id)
          .auth(f.viewerToken, { type: 'bearer' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(path + '/' + g.id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .delete(path + '/' + g.id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
  });
  it('enforces tenant boundaries for task events/assignees and lists public member profiles only', async () => {
    const foreign = await core.create('events', f.other, f.outsider, samples.events);
    expect(
      (
        await request(app)
          .post(base() + '/tasks')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ title: 'Bad event', eventId: foreign.id })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base() + '/tasks')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ title: 'Bad assignee', assignedTo: f.outsider })
      ).status,
    ).toBe(400);
    const task = await core.create('tasks', f.wedding, f.owner, {
      title: 'Assigned',
      assignedTo: f.viewer,
    });
    expect(task.assignedTo).toBe(f.viewer);
    const r = await request(app)
      .get(base() + '/members?sort=name&direction=asc&search=Synthetic&limit=1')
      .auth(f.viewerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    expect(r.body.items).toHaveLength(1);
    expect(r.text).not.toContain('password');
    expect(
      (
        await request(app)
          .get(base() + '/members')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(base() + '/members?status=owner')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get(base() + '/members')
          .auth(f.outsiderToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
  });
  const invitationToken = (url: string) =>
    new URLSearchParams(new URL(url).hash.slice(1)).get('token')!;
  it('creates hashed recipient-bound invitation links, accepts once and never downgrades existing roles', async () => {
    let r = await request(app)
      .post(base() + '/invitations')
      .auth(f.ownerToken, { type: 'bearer' })
      .send({ email: f.outsiderEmail, role: 'editor' });
    expect(r.status).toBe(201);
    const token = invitationToken(r.body.invitationUrl);
    const stored = (await db.query('SELECT token_hash FROM invitations WHERE id=$1', [r.body.id]))
      .rows[0]!;
    expect(stored.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(
      (
        await request(app)
          .post('/api/invitations/accept')
          .auth(f.viewerToken, { type: 'bearer' })
          .send({ token })
      ).status,
    ).toBe(404);
    r = await request(app)
      .post('/api/invitations/accept')
      .auth(f.outsiderToken, { type: 'bearer' })
      .send({ token });
    expect(r.status).toBe(200);
    expect(r.body.weddingId).toBe(f.wedding);
    expect(await access.requireRole(f.wedding, f.outsider)).toBe('editor');
    expect(
      (
        await request(app)
          .post('/api/invitations/accept')
          .auth(f.outsiderToken, { type: 'bearer' })
          .send({ token })
      ).status,
    ).toBe(404);
    const self = await core.invite(f.wedding, f.owner, { email: f.ownerEmail, role: 'viewer' });
    await core.acceptInvitation(f.owner, { token: invitationToken(String(self.invitationUrl)) });
    expect(await access.requireRole(f.wedding, f.owner)).toBe('owner');
  });
  it('protects invitation management, supports pagination, expiry, replacement and revocation', async () => {
    for (const token of [f.viewerToken, f.outsiderToken]) {
      const code = token === f.viewerToken ? 403 : 404;
      expect(
        (
          await request(app)
            .post(base() + '/invitations')
            .auth(token, { type: 'bearer' })
            .send({ email: f.outsiderEmail, role: 'viewer' })
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .get(base() + '/invitations')
            .auth(token, { type: 'bearer' })
        ).status,
      ).toBe(code);
      expect(
        (
          await request(app)
            .delete(base() + '/invitations/' + randomUUID())
            .auth(token, { type: 'bearer' })
        ).status,
      ).toBe(code);
    }
    const invite = await core.invite(f.wedding, f.owner, {
        email: f.outsiderEmail,
        role: 'viewer',
      }),
      token = invitationToken(String(invite.invitationUrl));
    expect(
      (
        await request(app)
          .post(base() + '/invitations')
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ email: f.outsiderEmail, role: 'viewer' })
      ).status,
    ).toBe(409);
    await db.query(
      "UPDATE invitations SET created_at=now()-interval '8 days',expires_at=now()-interval '1 day' WHERE id=$1",
      [invite.id],
    );
    await expect(core.acceptInvitation(f.outsider, { token })).rejects.toMatchObject({
      status: 404,
    });
    const replacement = await core.invite(f.wedding, f.owner, {
      email: f.outsiderEmail,
      role: 'viewer',
    });
    let r = await request(app)
      .get(base() + '/invitations?direction=asc&limit=1')
      .auth(f.ownerToken, { type: 'bearer' });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    const searched = await core.invitations(f.wedding, f.owner, { search: f.outsiderEmail });
    expect(searched.total).toBe(2);
    const absent = await core.invitations(f.wedding, f.owner, { search: 'absent-address' });
    expect(absent.total).toBe(0);
    expect(r.text).not.toContain('tokenHash');
    expect(
      (
        await request(app)
          .get(base() + '/invitations')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(base() + '/invitations?sort=name')
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    r = await request(app)
      .delete(base() + '/invitations/' + replacement.id)
      .auth(f.ownerToken, { type: 'bearer' });
    expect(r.status).toBe(204);
    expect(
      (
        await request(app)
          .delete(base() + '/invitations/' + replacement.id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(404);
    await expect(
      core.acceptInvitation(f.outsider, {
        token: invitationToken(String(replacement.invitationUrl)),
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      core.acceptInvitation(f.outsider, { token: randomBytes(32).toString('base64url') }),
    ).rejects.toMatchObject({ status: 404 });
  });
  it('serializes invitation acceptance so a single-use token cannot race', async () => {
    const invite = await core.invite(f.wedding, f.owner, {
        email: f.outsiderEmail,
        role: 'editor',
      }),
      token = invitationToken(String(invite.invitationUrl));
    const results = await Promise.allSettled([
      core.acceptInvitation(f.outsider, { token }),
      core.acceptInvitation(f.outsider, { token }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('prevents currency changes with expenses and deletes a complete wedding atomically', async () => {
    const event = await core.create('events', f.wedding, f.owner, samples.events);
    await db.query(
      'INSERT INTO expenses(wedding_id,event_id,description,amount_minor,currency,category) VALUES($1,$2,$3,100,$4,$5)',
      [f.wedding, event.id, 'Synthetic expense', 'PKR', 'hall'],
    );
    expect(
      (
        await request(app)
          .patch(base())
          .auth(f.ownerToken, { type: 'bearer' })
          .send({ currency: 'USD' })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .delete(base() + '/events/' + event.id)
          .auth(f.ownerToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect((await request(app).delete(base()).auth(f.ownerToken, { type: 'bearer' })).status).toBe(
      204,
    );
    expect(
      (await db.query('SELECT 1 FROM expenses WHERE wedding_id=$1', [f.wedding])).rowCount,
    ).toBe(0);
    expect(
      (
        await db.query(
          "SELECT wedding_id FROM audit_logs WHERE action='wedding.deleted' AND entity_id=$1",
          [f.wedding],
        )
      ).rows[0]!.wedding_id,
    ).toBeNull();
    expect((await request(app).get(base()).auth(f.ownerToken, { type: 'bearer' })).status).toBe(
      404,
    );
  });
});
