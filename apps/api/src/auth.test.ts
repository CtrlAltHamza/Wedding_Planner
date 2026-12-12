import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { SignJWT, decodeJwt } from 'jose';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { cookieNames } from './auth.js';
import { AuthService } from './services/auth.js';
import { MockEmailSender, SmtpEmailSender, createEmailSender } from './services/email.js';
import { hashPassword, verifyPassword } from './services/passwords.js';
import { testConfig, testEnvironment } from '../test/config.js';
import { loadConfig } from './config.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('Auth tests require an isolated *_test database');
const password = 'Synthetic-only9!Password';
const rawToken = () => randomBytes(32).toString('base64url');
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const fromPreview = (result: { developmentVerificationUrl?: string }) =>
  new URLSearchParams(new URL(result.developmentVerificationUrl!).hash.slice(1)).get('token')!;

describe('passwords and email configuration', () => {
  it('uses argon2id with the agreed cost and rejects malformed hashes', async () => {
    const hash = await hashPassword(password);
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(hash, password)).toBe(true);
    expect(await verifyPassword(hash, 'wrong')).toBe(false);
    expect(await verifyPassword('invalid', password)).toBe(false);
  });
  it('rejects mock mail in production and incomplete SMTP configuration', () => {
    expect(() =>
      loadConfig(testEnvironment({ NODE_ENV: 'production', EMAIL_PROVIDER: 'mock' })),
    ).toThrow();
    expect(() => loadConfig(testEnvironment({ EMAIL_PROVIDER: 'smtp' }))).toThrow();
    expect(() =>
      loadConfig(testEnvironment({ NODE_ENV: 'production', EMAIL_FROM: 'noreply@example.test' })),
    ).toThrow();
    expect(createEmailSender(testConfig())).toBeInstanceOf(MockEmailSender);
    expect(createEmailSender(testConfig({ NODE_ENV: 'production' }))).toBeInstanceOf(
      SmtpEmailSender,
    );
    expect(() => new SmtpEmailSender(testConfig())).toThrow();
  });
  it('sends a fixed plain-text template through an injected SMTP transport', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const sender = new SmtpEmailSender(testConfig({ NODE_ENV: 'production' }), { sendMail });
    await sender.sendVerification(
      'synthetic@example.test',
      'https://example.test/verify-email#token=synthetic',
    );
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'synthetic@example.test',
        subject: 'Verify your Wedding Planner account',
      }),
    );
    expect(sendMail.mock.calls[0]![0].text).toContain('#token=synthetic');
    sendMail.mockRejectedValueOnce(new Error('synthetic SMTP failure'));
    await expect(
      sender.sendVerification('synthetic@example.test', 'https://example.test'),
    ).rejects.toThrow();
  });
});

describe.skipIf(!testUrl)('authentication with PostgreSQL', () => {
  const db = createDatabase(testUrl!);
  const config = testConfig({ DATABASE_URL: testUrl, AUTH_RATE_LIMIT_MAX: '1000' });
  const sender = new MockEmailSender();
  const revoked = vi.fn();
  const delay = vi.fn().mockResolvedValue(undefined);
  let auth: AuthService;
  let app: ReturnType<typeof createApp>;
  beforeAll(async () => {
    auth = await AuthService.create(db, config, sender, {
      pause: delay,
      onSessionRevoked: revoked,
    });
    app = createApp({ config, database: db, authService: auth });
  });
  beforeEach(async () => {
    await db.query('DELETE FROM email_outbox');
    await db.query('DELETE FROM email_verification_tokens');
    await db.query('DELETE FROM refresh_tokens');
    delay.mockClear();
    revoked.mockClear();
  });
  afterAll(() => db.end());
  async function fixture(verified = true) {
    const email = randomUUID() + '@example.test';
    const result = await auth.signup({ email, displayName: 'Synthetic planner', password });
    const token = fromPreview(result);
    if (verified) await auth.verifyEmail({ token });
    const u = (await db.query<{ id: string }>('SELECT id FROM users WHERE email=$1', [email]))
      .rows[0]!;
    return { email, token, id: u.id };
  }
  it('validates strength, email and strict signup fields before writing', async () => {
    for (const data of [
      { email: 'bad', displayName: 'A', password },
      { email: 'a@example.test', displayName: 'A', password: 'weak' },
      { email: 'a@example.test', displayName: 'A', password, verified_at: new Date() },
      { email: 'a@example.test', displayName: ' ', password },
    ])
      expect((await request(app).post('/api/auth/signup').send(data)).status).toBe(400);
    expect(
      (await request(app).post('/api/auth/login').send({ email: 'bad', password })).status,
    ).toBe(400);
  });
  it('stores only verification hashes and returns a generic duplicate response', async () => {
    const f = await fixture(false);
    const row = (
      await db.query('SELECT token_hash FROM email_verification_tokens WHERE user_id=$1', [f.id])
    ).rows[0]!;
    expect(row.token_hash).toBe(digest(f.token));
    expect(row.token_hash).not.toBe(f.token);
    expect(
      (await db.query('SELECT status,provider FROM email_outbox WHERE user_id=$1', [f.id])).rows[0],
    ).toMatchObject({ status: 'pending', provider: 'mock' });
    const duplicate = await request(app)
      .post('/api/auth/signup')
      .send({ email: f.email, displayName: 'Other', password });
    expect(duplicate.status).toBe(202);
    expect(duplicate.body.developmentVerificationUrl).toBeUndefined();
    expect(
      (await db.query('SELECT count(*)::int AS n FROM users WHERE email=$1', [f.email])).rows[0]!.n,
    ).toBe(1);
  });
  it('never includes verification previews in production responses', async () => {
    const prodConfig = testConfig({ NODE_ENV: 'production', DATABASE_URL: testUrl });
    const prod = await AuthService.create(db, prodConfig, new MockEmailSender(), { pause: delay });
    expect(
      await prod.signup({
        email: randomUUID() + '@example.test',
        displayName: 'Synthetic',
        password,
      }),
    ).toEqual({ message: 'If the address is eligible, a verification email will be sent.' });
  });
  it('rejects unknown, malformed, expired and already-used verification links', async () => {
    await expect(auth.verifyEmail({ token: rawToken() })).rejects.toMatchObject({
      code: 'INVALID_VERIFICATION',
    });
    expect(
      (await request(app).post('/api/auth/verify-email').send({ token: 'short' })).status,
    ).toBe(400);
    const f = await fixture(false);
    await db.query(
      "UPDATE email_verification_tokens SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE user_id=$1",
      [f.id],
    );
    await expect(auth.verifyEmail({ token: f.token })).rejects.toMatchObject({
      code: 'INVALID_VERIFICATION',
    });
    const g = await fixture(false);
    expect(
      (await request(app).post('/api/auth/verify-email').send({ token: g.token })).status,
    ).toBe(200);
    await expect(auth.verifyEmail({ token: g.token })).rejects.toMatchObject({
      code: 'INVALID_VERIFICATION',
    });
    expect(
      (await db.query('SELECT used_at FROM email_verification_tokens WHERE user_id=$1', [g.id]))
        .rows[0]!.used_at,
    ).not.toBeNull();
  });
  it('allows only one successful concurrent email verification', async () => {
    const f = await fixture(false);
    const results = await Promise.allSettled([
      auth.verifyEmail({ token: f.token }),
      auth.verifyEmail({ token: f.token }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('resends at most once per minute and conceals unknown and verified users', async () => {
    const f = await fixture(false);
    expect(
      (await auth.resendVerification({ email: f.email })).developmentVerificationUrl,
    ).toBeUndefined();
    await db.query(
      "UPDATE email_verification_tokens SET created_at=now()-interval '2 minutes' WHERE user_id=$1",
      [f.id],
    );
    expect(
      (await auth.resendVerification({ email: f.email })).developmentVerificationUrl,
    ).toContain('#token=');
    await auth.verifyEmail({ token: f.token });
    expect(
      (await auth.resendVerification({ email: f.email })).developmentVerificationUrl,
    ).toBeUndefined();
    expect(
      (
        await request(app)
          .post('/api/auth/resend-verification')
          .send({ email: randomUUID() + '@example.test' })
      ).status,
    ).toBe(202);
  });
  it('requires verification and conceals unknown users with a password hash check and delay', async () => {
    const f = await fixture(false);
    await expect(auth.login({ email: f.email, password })).rejects.toMatchObject({
      code: 'EMAIL_UNVERIFIED',
    });
    await expect(
      auth.login({ email: randomUUID() + '@example.test', password }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(delay).toHaveBeenCalledWith(200);
    const realDelay = await AuthService.create(db, config, sender);
    const start = performance.now();
    await expect(
      realDelay.login({ email: randomUUID() + '@example.test', password }),
    ).rejects.toMatchObject({ status: 401 });
    expect(performance.now() - start).toBeGreaterThanOrEqual(180);
  });
  it('locks after five failures, increases delay and resets after expiry', async () => {
    const f = await fixture();
    for (let i = 0; i < 5; i++)
      await expect(
        auth.login({ email: f.email, password: 'Wrong9!Password' }),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(delay.mock.calls.map((c) => c[0])).toEqual([200, 400, 800, 1600, 2000]);
    await expect(auth.login({ email: f.email, password })).rejects.toMatchObject({
      code: 'ACCOUNT_LOCKED',
    });
    await db.query("UPDATE users SET locked_until=now()-interval '1 second' WHERE id=$1", [f.id]);
    await expect(auth.login({ email: f.email, password: 'Wrong9!Password' })).rejects.toMatchObject(
      { code: 'INVALID_CREDENTIALS' },
    );
    expect(delay).toHaveBeenLastCalledWith(200);
    await auth.login({ email: f.email, password });
    expect(
      (await db.query('SELECT failed_login_count,locked_until FROM users WHERE id=$1', [f.id]))
        .rows[0],
    ).toMatchObject({ failed_login_count: 0, locked_until: null });
  });
  it('issues 15-minute JWTs and hashed refresh/CSRF credentials in secure cookies', async () => {
    const f = await fixture();
    const response = await request(app).post('/api/auth/login').send({ email: f.email, password });
    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(['accessToken', 'user']);
    expect(response.body.user).toEqual({
      id: f.id,
      displayName: 'Synthetic planner',
      email: f.email,
    });
    const jwt = decodeJwt(response.body.accessToken);
    expect(jwt.exp! - jwt.iat!).toBe(900);
    expect(jwt.email).toBeUndefined();
    const cookies = response.headers['set-cookie'] as unknown as string[];
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toMatch(/^__Host-wp_refresh=/);
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('Secure');
    expect(cookies[0]).toContain('SameSite=Strict');
    expect(cookies[0]).not.toContain('Domain=');
    expect(cookies[1]).not.toContain('HttpOnly');
    const raw = cookies[0]!.split(';')[0]!.split('=')[1]!;
    const row = (await db.query('SELECT * FROM refresh_tokens WHERE user_id=$1', [f.id])).rows[0]!;
    expect(row.token_hash).toBe(digest(raw));
    expect(row.csrf_hash).not.toBe(cookies[1]!.split(';')[0]!.split('=')[1]);
    const me = await request(app)
      .get('/api/auth/me')
      .auth(response.body.accessToken, { type: 'bearer' });
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(f.id);
  });
  it('protects refresh/logout with CSRF, rotates once and revokes a reused family', async () => {
    const f = await fixture(),
      s = await auth.login({ email: f.email, password });
    for (const csrf of [undefined, 'invalid', rawToken()]) {
      await expect(auth.refresh(s.refreshToken, csrf)).rejects.toMatchObject({
        code: 'CSRF_INVALID',
      });
      await expect(auth.logout(s.refreshToken, csrf)).rejects.toMatchObject({
        code: 'CSRF_INVALID',
      });
    }
    const next = await auth.refresh(s.refreshToken, s.csrfToken);
    expect(next.refreshToken).not.toBe(s.refreshToken);
    expect(next.csrfToken).not.toBe(s.csrfToken);
    expect(next.expiresAt).toEqual(s.expiresAt);
    await expect(auth.authenticate(next.accessToken)).resolves.toMatchObject({ userId: f.id });
    await expect(auth.refresh(s.refreshToken, s.csrfToken)).rejects.toMatchObject({ status: 401 });
    expect(revoked).toHaveBeenCalled();
    await expect(auth.authenticate(next.accessToken)).rejects.toMatchObject({ status: 401 });
    expect(
      (
        await db.query(
          'SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id=$1 AND revoked_at IS NULL',
          [f.id],
        )
      ).rows[0]!.n,
    ).toBe(0);
  });
  it('serializes simultaneous refreshes and leaves no usable replayed session', async () => {
    const f = await fixture(),
      s = await auth.login({ email: f.email, password });
    const results = await Promise.allSettled([
      auth.refresh(s.refreshToken, s.csrfToken),
      auth.refresh(s.refreshToken, s.csrfToken),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const valid = results.find((r) => r.status === 'fulfilled')!;
    if (valid.status === 'fulfilled')
      await expect(auth.authenticate(valid.value.accessToken)).rejects.toMatchObject({
        status: 401,
      });
  });
  it('serializes refresh/logout, revokes access immediately and permits no-cookie logout', async () => {
    const f = await fixture(),
      s = await auth.login({ email: f.email, password });
    await Promise.allSettled([
      auth.refresh(s.refreshToken, s.csrfToken),
      auth.logout(s.refreshToken, s.csrfToken),
    ]);
    await expect(auth.authenticate(s.accessToken)).rejects.toMatchObject({ status: 401 });
    expect(
      (
        await db.query(
          'SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id=$1 AND revoked_at IS NULL',
          [f.id],
        )
      ).rows[0]!.n,
    ).toBe(0);
    expect((await request(app).post('/api/auth/logout').send({})).status).toBe(204);
  });
  it('rejects invalid and expired refresh credentials', async () => {
    await expect(auth.refresh('short', rawToken())).rejects.toMatchObject({ status: 401 });
    await expect(auth.refresh(rawToken(), rawToken())).rejects.toMatchObject({ status: 401 });
    await expect(auth.logout('short', rawToken())).rejects.toMatchObject({ status: 401 });
    const f = await fixture(),
      s = await auth.login({ email: f.email, password });
    await db.query(
      "UPDATE refresh_tokens SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE user_id=$1",
      [f.id],
    );
    await expect(auth.refresh(s.refreshToken, s.csrfToken)).rejects.toMatchObject({ status: 401 });
    await expect(auth.authenticate(s.accessToken)).rejects.toMatchObject({ status: 401 });
  });
  it('clears invalid cookies, preserves cookies on CSRF failure, and requires empty mutation bodies', async () => {
    const f = await fixture(),
      s = await auth.login({ email: f.email, password }),
      names = cookieNames(config);
    const cookie = names.refresh + '=' + s.refreshToken;
    let response = await request(app).post('/api/auth/refresh').set('Cookie', cookie).send({});
    expect(response.status).toBe(403);
    expect(response.headers['set-cookie']).toBeUndefined();
    response = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', s.csrfToken)
      .send({ admin: true });
    expect(response.status).toBe(400);
    response = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', names.refresh + '=' + rawToken())
      .set('X-CSRF-Token', s.csrfToken)
      .send({});
    expect(response.status).toBe(401);
    expect(response.headers['set-cookie']).toHaveLength(2);
    response = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', s.csrfToken)
      .send({});
    expect(response.status).toBe(200);
    response = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', s.csrfToken)
      .send({});
    expect(response.status).toBe(204);
    expect(response.headers['set-cookie']).toHaveLength(2);
    expect(cookieNames(testConfig({ COOKIE_SECURE: 'false' })).refresh).toBe('wp_refresh');
  });
  it('rejects wrong algorithms, keys, claims, issuers, audiences and expired JWTs', async () => {
    const f = await fixture(),
      s = await auth.login({ email: f.email, password }),
      claims = decodeJwt(s.accessToken);
    for (const overrides of [
      { iss: 'wrong' },
      { aud: 'wrong' },
      { exp: 1 },
      { sub: 'invalid' },
      { sid: 'invalid' },
      { jti: undefined },
    ]) {
      const jwt = await new SignJWT({ ...claims, ...overrides })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .sign(Buffer.from(config.jwtSecret, 'hex'));
      await expect(auth.authenticate(jwt)).rejects.toMatchObject({ status: 401 });
    }
    const wrongKey = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(randomBytes(32));
    await expect(auth.authenticate(wrongKey)).rejects.toMatchObject({ status: 401 });
    const wrongAlg = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS384', typ: 'JWT' })
      .sign(randomBytes(48));
    await expect(auth.authenticate(wrongAlg)).rejects.toMatchObject({ status: 401 });
    for (const header of [
      '',
      'Basic synthetic',
      'Bearer malformed',
      'Bearer ' + 'a'.repeat(4100),
    ]) {
      const r = await request(app).get('/api/auth/me').set('Authorization', header);
      expect(r.status).toBe(401);
    }
  });
  it('limits sensitive authentication endpoints', async () => {
    const limited = createApp({
      config: { ...config, authRateLimitMax: 1 },
      database: db,
      authService: auth,
    });
    expect((await request(limited).post('/api/auth/signup').send({})).status).toBe(400);
    expect((await request(limited).post('/api/auth/login').send({})).status).toBe(429);
  });
  it('delivers a queued mock verification without retaining raw tokens', async () => {
    const send = vi.spyOn(sender, 'sendVerification');
    const f = await fixture(false);
    expect(await auth.processEmailQueueOnce()).toBe(true);
    expect(send).toHaveBeenCalledWith(f.email, expect.stringContaining('#token='));
    expect(
      (await db.query('SELECT status,attempt_count FROM email_outbox WHERE user_id=$1', [f.id]))
        .rows[0],
    ).toMatchObject({ status: 'sent', attempt_count: 1 });
    expect(await auth.processEmailQueueOnce()).toBe(false);
  });
  it('retries provider failures and dead-letters the fifth attempt', async () => {
    const send = vi
      .spyOn(sender, 'sendVerification')
      .mockRejectedValue(new Error('synthetic secret must not be logged'));
    const f = await fixture(false);
    for (let i = 1; i <= 5; i++) {
      await db.query(
        "UPDATE email_outbox SET next_attempt_at=now()-interval '1 second' WHERE user_id=$1",
        [f.id],
      );
      await auth.processEmailQueueOnce();
      const job = (await db.query('SELECT * FROM email_outbox WHERE user_id=$1', [f.id])).rows[0]!;
      expect(job.status).toBe(i === 5 ? 'dead_letter' : 'failed');
      expect(job.attempt_count).toBe(i);
      expect(job.error_code).toBe('PROVIDER_FAILURE');
      expect(job.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
    }
    expect(send).toHaveBeenCalledTimes(5);
  });
  it('recovers abandoned leases and stops exhausted processing jobs', async () => {
    const f = await fixture(false);
    await db.query(
      "UPDATE email_outbox SET status='processing',attempt_count=1,lease_until=now()-interval '1 second',lease_token=$2 WHERE user_id=$1",
      [f.id, randomUUID()],
    );
    await auth.processEmailQueueOnce();
    expect(
      (await db.query('SELECT status,attempt_count FROM email_outbox WHERE user_id=$1', [f.id]))
        .rows[0],
    ).toMatchObject({ status: 'sent', attempt_count: 2 });
    await db.query(
      "UPDATE email_outbox SET status='processing',attempt_count=5,lease_until=now()-interval '1 second' WHERE user_id=$1",
      [f.id],
    );
    expect(await auth.processEmailQueueOnce()).toBe(false);
    expect(
      (await db.query('SELECT status,error_code FROM email_outbox WHERE user_id=$1', [f.id]))
        .rows[0],
    ).toMatchObject({ status: 'dead_letter', error_code: 'LEASE_EXHAUSTED' });
  });
  it('skips expired or verified proofs and refuses delivery after configuration changes', async () => {
    const f = await fixture(false);
    await db.query(
      "UPDATE email_verification_tokens SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE user_id=$1",
      [f.id],
    );
    await auth.processEmailQueueOnce();
    expect(
      (await db.query('SELECT status FROM email_outbox WHERE user_id=$1', [f.id])).rows[0]!.status,
    ).toBe('cancelled');
    const g = await fixture(false);
    await db.query("UPDATE email_outbox SET provider='smtp' WHERE user_id=$1", [g.id]);
    await auth.processEmailQueueOnce();
    expect(
      (await db.query('SELECT error_code FROM email_outbox WHERE user_id=$1', [g.id])).rows[0]!
        .error_code,
    ).toBe('CONFIG_CHANGED');
    const h = await fixture(false);
    const changed = await AuthService.create(
      db,
      { ...config, jwtSecret: randomBytes(32).toString('hex') },
      sender,
    );
    await changed.processEmailQueueOnce();
    expect(
      (await db.query('SELECT error_code FROM email_outbox WHERE user_id=$1', [h.id])).rows[0]!
        .error_code,
    ).toBe('CONFIG_CHANGED');
    const j = await fixture(false);
    await auth.verifyEmail({ token: j.token });
    expect(
      (await db.query('SELECT status FROM email_outbox WHERE user_id=$1', [j.id])).rows[0]!.status,
    ).toBe('cancelled');
  });
  it('claims a queued email once when workers overlap', async () => {
    await fixture(false);
    const send = vi.spyOn(sender, 'sendVerification');
    const results = await Promise.all([auth.processEmailQueueOnce(), auth.processEmailQueueOnce()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
