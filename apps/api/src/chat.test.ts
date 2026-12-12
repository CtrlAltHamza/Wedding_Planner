import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterEach, afterAll, describe, it, expect, vi } from 'vitest';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { SignJWT, decodeJwt } from 'jose';
import request from 'supertest';
import type { AddressInfo } from 'node:net';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { RealtimeChat, RateGate } from './chat.js';
import { AuthService } from './services/auth.js';
import type { Session } from './services/auth.js';
import { AuthorizationService } from './services/authorization.js';
import { CoreService } from './services/core.js';
import { ChatService } from './services/chat.js';
import { MockEmailSender } from './services/email.js';
import { hashPassword } from './services/passwords.js';
import { testConfig } from '../test/config.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('Chat tests require an isolated *_test database');
describe('socket rate gate', () => {
  it('shares identity buckets, bounds bursts and resets expired windows', () => {
    let now = 0;
    const gate = new RateGate(2, 1000, () => now);
    gate.take('u');
    gate.take('u');
    expect(() => gate.take('u')).toThrow();
    gate.take('v');
    now = 1001;
    expect(() => gate.take('u')).not.toThrow();
  });
});
type Ack = {
  ok: boolean;
  data?: { id?: string; body?: string; eventId?: string };
  error?: { code: string; message: string };
};
describe.skipIf(!testUrl)('authenticated event chat over real Socket.IO connections', () => {
  const db = createDatabase(testUrl!),
    config = testConfig({
      DATABASE_URL: testUrl,
      RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_MAX: '1000',
      CHAT_MESSAGE_RATE_MAX: '3',
    });
  let realtime: RealtimeChat,
    auth: AuthService,
    access: AuthorizationService,
    core: CoreService,
    chat: ChatService,
    app: ReturnType<typeof createApp>,
    url: string,
    hash: string;
  const clients: Socket[] = [];
  let f: {
    owner: string;
    viewer: string;
    outsider: string;
    wedding: string;
    other: string;
    event: string;
    foreignEvent: string;
    sessions: Session[];
  };
  const password = 'Synthetic9!Planner';
  beforeAll(async () => {
    hash = await hashPassword(password);
    auth = await AuthService.create(db, config, new MockEmailSender(), {
      pause: async () => {},
      onSessionRevoked: (id) => realtime?.revokeSession(id),
    });
    access = new AuthorizationService(db, (wedding, user) =>
      realtime?.revokeMembership(wedding, user),
    );
    core = new CoreService(db, access, config);
    chat = new ChatService(access);
    app = createApp({
      config,
      database: db,
      authService: auth,
      authorization: access,
      coreService: core,
      chat,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    realtime = new RealtimeChat(server, auth, chat, config);
  });
  beforeEach(async () => {
    const users = [];
    for (let i = 0; i < 3; i++)
      users.push(
        (
          await db.query(
            'INSERT INTO users(email,display_name,password_hash,verified_at) VALUES($1,$2,$3,now()) RETURNING id,email',
            [randomUUID() + '@example.test', 'Synthetic chatter', hash],
          )
        ).rows[0]!,
      );
    const wedding = String(
        (await core.createWedding(users[0].id, { name: 'Chat wedding', weddingDate: '2027-06-01' }))
          .id,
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
            name: 'Other',
            startsAt: '2027-06-01T12:00:00Z',
          })
        ).id,
      );
    f = {
      owner: users[0].id,
      viewer: users[1].id,
      outsider: users[2].id,
      wedding,
      other,
      event,
      foreignEvent,
      sessions: await Promise.all(users.map((u) => auth.login({ email: u.email, password }))),
    };
  });
  afterEach(() => {
    for (const socket of clients.splice(0)) socket.disconnect();
  });
  afterAll(async () => {
    await realtime.close();
    await db.end();
  });
  function connect(token: string, origin = 'http://localhost:5173') {
    return new Promise<Socket>((resolve, reject) => {
      const socket = io(url, {
        auth: { token },
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
        timeout: 1500,
        extraHeaders: { Origin: origin },
      });
      clients.push(socket);
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  }
  function emit(socket: Socket, event: string, data: unknown) {
    return new Promise<Ack>((resolve, reject) =>
      socket
        .timeout(2500)
        .emit(event, data, (error: Error | null, response: Ack) =>
          error ? reject(error) : resolve(response),
        ),
    );
  }
  const room = () => ({ weddingId: f.wedding, eventId: f.event });
  const message = (body = 'Synthetic message', clientMessageId = randomUUID()) => ({
    ...room(),
    clientMessageId,
    body,
  });
  it('rejects missing/invalid authentication and unapproved origins at connection time', async () => {
    await expect(connect('invalid')).rejects.toThrow('UNAUTHENTICATED');
    await expect(connect('')).rejects.toThrow('UNAUTHENTICATED');
    await expect(
      connect(f.sessions[0]!.accessToken, 'https://evil.example.test'),
    ).rejects.toThrow();
  });
  it('checks wedding/event membership on join and rejects unjoined writes, viewer writes and malformed values', async () => {
    const owner = await connect(f.sessions[0]!.accessToken),
      viewer = await connect(f.sessions[1]!.accessToken),
      outsider = await connect(f.sessions[2]!.accessToken);
    expect((await emit(owner, 'chat:message', message())).error?.code).toBe('ROOM_REQUIRED');
    expect((await emit(outsider, 'chat:join', room())).error?.code).toBe('NOT_FOUND');
    expect(
      (await emit(owner, 'chat:join', { weddingId: f.wedding, eventId: f.foreignEvent })).error
        ?.code,
    ).toBe('NOT_FOUND');
    expect(
      (await emit(owner, 'chat:join', { weddingId: 'invalid', eventId: f.event })).error?.code,
    ).toBe('VALIDATION_ERROR');
    expect((await emit(owner, 'chat:join', room())).ok).toBe(true);
    expect((await emit(viewer, 'chat:join', room())).ok).toBe(true);
    expect((await emit(viewer, 'chat:message', message())).error?.code).toBe('FORBIDDEN');
    expect((await emit(owner, 'chat:message', message('x'.repeat(4001)))).error?.code).toBe(
      'VALIDATION_ERROR',
    );
    expect((await emit(owner, 'chat:message', message(' \u0000 '))).error?.code).toBe(
      'VALIDATION_ERROR',
    );
    expect((await emit(owner, 'chat:leave', room())).ok).toBe(true);
    expect((await emit(owner, 'chat:typing', { ...room(), typing: true })).error?.code).toBe(
      'ROOM_REQUIRED',
    );
  });
  it('persists plain text, strips controls, broadcasts only to event members, and deduplicates retried IDs', async () => {
    const owner = await connect(f.sessions[0]!.accessToken),
      viewer = await connect(f.sessions[1]!.accessToken),
      outsider = await connect(f.sessions[2]!.accessToken);
    await emit(owner, 'chat:join', room());
    await emit(viewer, 'chat:join', room());
    const received = vi.fn(),
      foreign = vi.fn();
    viewer.on('chat:message', received);
    outsider.on('chat:message', foreign);
    const value = message('  <script>inert text</script>\u0000  ');
    const first = await emit(owner, 'chat:message', value);
    expect(first.ok).toBe(true);
    expect(first.data?.body).toBe('<script>inert text</script>');
    expect((await emit(owner, 'chat:message', value)).data?.id).toBe(first.data?.id);
    expect(
      (await emit(owner, 'chat:message', { ...value, body: 'Different content' })).error?.code,
    ).toBe('MESSAGE_CONFLICT');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(received).toHaveBeenCalledTimes(1);
    expect(foreign).not.toHaveBeenCalled();
    expect(
      (await db.query('SELECT count(*)::int AS n FROM messages WHERE event_id=$1', [f.event]))
        .rows[0]!.n,
    ).toBe(1);
    expect(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM audit_logs WHERE action='message.created' AND wedding_id=$1",
          [f.wedding],
        )
      ).rows[0]!.n,
    ).toBe(1);
  });
  it('broadcasts bounded typing indicators, supports leave, and shares message limits across tabs', async () => {
    const owner = await connect(f.sessions[0]!.accessToken),
      second = await connect(f.sessions[0]!.accessToken),
      viewer = await connect(f.sessions[1]!.accessToken);
    await emit(owner, 'chat:join', room());
    await emit(second, 'chat:join', room());
    await emit(viewer, 'chat:join', room());
    const typing = vi.fn();
    viewer.on('chat:typing', typing);
    expect((await emit(owner, 'chat:typing', { ...room(), typing: true })).ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(typing).toHaveBeenCalledWith(expect.objectContaining({ userId: f.owner, typing: true }));
    for (let i = 0; i < 9; i++)
      expect((await emit(owner, 'chat:typing', { ...room(), typing: false })).ok).toBe(true);
    expect((await emit(owner, 'chat:typing', { ...room(), typing: false })).error?.code).toBe(
      'RATE_LIMITED',
    );
    const value = message();
    await emit(owner, 'chat:message', value);
    await emit(second, 'chat:message', value);
    await emit(owner, 'chat:message', value);
    expect((await emit(second, 'chat:message', value)).error?.code).toBe('RATE_LIMITED');
    expect((await emit(viewer, 'chat:leave', room())).ok).toBe(true);
  });
  it('disconnects revoked sessions and memberships immediately', async () => {
    const owner = await connect(f.sessions[0]!.accessToken),
      viewer = await connect(f.sessions[1]!.accessToken);
    await emit(owner, 'chat:join', room());
    await emit(viewer, 'chat:join', room());
    const removed = new Promise<void>((resolve) => viewer.once('disconnect', () => resolve()));
    await access.removeMember(f.wedding, f.owner, f.viewer);
    await removed;
    expect(viewer.connected).toBe(false);
    const loggedOut = new Promise<void>((resolve) => owner.once('disconnect', () => resolve()));
    await auth.logout(f.sessions[0]!.refreshToken, f.sessions[0]!.csrfToken);
    await loggedOut;
    expect(owner.connected).toBe(false);
    await expect(connect(f.sessions[0]!.accessToken)).rejects.toThrow('UNAUTHENTICATED');
  });
  it('rechecks recipients even if membership is removed outside the application callbacks', async () => {
    const owner = await connect(f.sessions[0]!.accessToken),
      viewer = await connect(f.sessions[1]!.accessToken);
    await emit(owner, 'chat:join', room());
    await emit(viewer, 'chat:join', room());
    const received = vi.fn();
    viewer.on('chat:message', received);
    await db.query('DELETE FROM wedding_members WHERE wedding_id=$1 AND user_id=$2', [
      f.wedding,
      f.viewer,
    ]);
    expect((await emit(owner, 'chat:message', message())).ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(received).not.toHaveBeenCalled();
    expect((await emit(viewer, 'chat:typing', { ...room(), typing: true })).error?.code).toBe(
      'ROOM_REQUIRED',
    );
  });
  it('disconnects at access-token expiry and requires fresh authentication on reconnect', async () => {
    const claims = decodeJwt(f.sessions[0]!.accessToken);
    claims.exp = Math.floor(Date.now() / 1000) + 2;
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(Buffer.from(config.jwtSecret, 'hex'));
    const socket = await connect(token);
    await new Promise<void>((resolve) => socket.once('disconnect', () => resolve()));
    expect(socket.connected).toBe(false);
  });
  it('paginates persisted history without losing microsecond timestamps, validates cursors and denies IDOR', async () => {
    for (let i = 0; i < 5; i++)
      await db.query(
        'INSERT INTO messages(wedding_id,event_id,sender_id,client_message_id,body,created_at) VALUES($1,$2,$3,$4,$5,$6)',
        [
          f.wedding,
          f.event,
          f.owner,
          randomUUID(),
          'Message ' + i,
          '2027-06-01T12:00:00.00000' + i + 'Z',
        ],
      );
    const first = await chat.history(f.owner, room(), { limit: 2 });
    expect(first.items.map((i) => i.body)).toEqual(['Message 3', 'Message 4']);
    expect(first.nextCursor).not.toBeNull();
    const second = await chat.history(f.owner, room(), { limit: 2, cursor: first.nextCursor });
    expect(second.items.map((i) => i.body)).toEqual(['Message 1', 'Message 2']);
    const third = await chat.history(f.owner, room(), { limit: 2, cursor: second.nextCursor });
    expect(third.items.map((i) => i.body)).toEqual(['Message 0']);
    expect(third.nextCursor).toBeNull();
    const path = '/api/weddings/' + f.wedding + '/events/' + f.event + '/messages';
    expect(
      (await request(app).get(path).auth(f.sessions[1]!.accessToken, { type: 'bearer' })).body
        .items,
    ).toHaveLength(5);
    expect(
      (await request(app).get(path).auth(f.sessions[2]!.accessToken, { type: 'bearer' })).status,
    ).toBe(404);
    expect((await request(app).get(path)).status).toBe(401);
    expect(
      (
        await request(app)
          .get(path + '?cursor=invalid')
          .auth(f.sessions[0]!.accessToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get(path + '?limit=101')
          .auth(f.sessions[0]!.accessToken, { type: 'bearer' })
      ).status,
    ).toBe(400);
    await expect(
      chat.history(f.owner, { weddingId: f.wedding, eventId: f.foreignEvent }, {}),
    ).rejects.toMatchObject({ status: 404 });
  });
});
