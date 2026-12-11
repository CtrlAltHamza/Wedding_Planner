import {
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { SignJWT, jwtVerify } from 'jose';
import type { Pool, PoolClient } from 'pg';
import {
  signupSchema,
  loginSchema,
  verificationSchema,
  resendVerificationSchema,
  secretTokenSchema,
  uuidSchema,
} from '@wedding-planner/shared';
import type { AppConfig } from '../config.js';
import { withTransaction } from '../db.js';
import { ApiError } from '../errors.js';
import { hashPassword, verifyPassword } from './passwords.js';
import type { EmailSender } from './email.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const opaque = () => randomBytes(32).toString('base64url');
const unauthorized = () => new ApiError(401, 'UNAUTHENTICATED', 'Sign in again');
const credentialsError = () =>
  new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
const verificationError = () =>
  new ApiError(400, 'INVALID_VERIFICATION', 'The verification link is invalid or expired');
const issuer = 'wedding-planner';
const audience = 'wedding-planner-api';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  verified_at: Date | null;
  failed_login_count: number;
  locked_until: Date | null;
}
interface RefreshRow {
  id: string;
  user_id: string;
  family_id: string;
  csrf_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
}
export interface PublicUser {
  id: string;
  displayName: string;
  email: string;
}
export interface Actor {
  userId: string;
  sessionId: string;
  user: PublicUser;
}
export interface Session {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  expiresAt: Date;
  user: PublicUser;
}
interface AuthOptions {
  pause?: (ms: number) => Promise<unknown>;
  onSessionRevoked?: (familyId: string) => void;
}
const publicUser = (u: UserRow): PublicUser => ({
  id: u.id,
  displayName: u.display_name,
  email: u.email,
});

export class AuthService {
  private readonly signingKey: Buffer;
  private readonly verificationKey: Buffer;
  private constructor(
    private readonly db: Pool,
    private readonly config: AppConfig,
    private readonly sender: EmailSender,
    private readonly dummyHash: string,
    private readonly options: AuthOptions,
  ) {
    this.signingKey = Buffer.from(config.jwtSecret, 'hex');
    this.verificationKey = Buffer.from(
      hkdfSync('sha256', this.signingKey, Buffer.alloc(0), 'email-verification-v1', 32),
    );
  }
  static async create(db: Pool, config: AppConfig, sender: EmailSender, options: AuthOptions = {}) {
    return new AuthService(db, config, sender, await hashPassword(opaque()), options);
  }
  private verificationToken(id: string, userId: string) {
    return createHmac('sha256', this.verificationKey)
      .update(id + ':' + userId)
      .digest('base64url');
  }
  private verificationUrl(token: string) {
    const url = new URL('/verify-email', this.config.webOrigins[0]!);
    // Fragment avoids tokens in HTTP request paths and proxy access logs.
    url.hash = new URLSearchParams({ token }).toString();
    return url.toString();
  }
  private async audit(
    c: PoolClient,
    actor: string,
    action: string,
    entityId: string,
    requestId: string | null,
  ) {
    await c.query(
      'INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,request_id) VALUES($1,$2,$3,$4,$5)',
      [actor, action, 'user', entityId, requestId],
    );
  }
  private async queueVerification(c: PoolClient, userId: string) {
    const id = randomUUID();
    const token = this.verificationToken(id, userId);
    await c.query(
      "INSERT INTO email_verification_tokens(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '24 hours')",
      [id, userId, digest(token)],
    );
    await c.query('INSERT INTO email_outbox(user_id,verification_id,provider) VALUES($1,$2,$3)', [
      userId,
      id,
      this.sender.provider,
    ]);
    return token;
  }
  private preview(token: string | undefined) {
    return this.config.nodeEnv !== 'production' && this.sender.provider === 'mock' && token
      ? { developmentVerificationUrl: this.verificationUrl(token) }
      : {};
  }
  async signup(input: unknown, requestId: string | null = null) {
    const data = signupSchema.parse(input);
    const hash = await hashPassword(data.password);
    const token = await withTransaction(this.db, async (c) => {
      const user = (
        await c.query<{ id: string }>(
          'INSERT INTO users(email,display_name,password_hash) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id',
          [data.email, data.displayName, hash],
        )
      ).rows[0];
      if (!user) return undefined;
      const proof = await this.queueVerification(c, user.id);
      await this.audit(c, user.id, 'auth.signup', user.id, requestId);
      return proof;
    });
    return {
      message: 'If the address is eligible, a verification email will be sent.',
      ...this.preview(token),
    };
  }
  async resendVerification(input: unknown) {
    const { email } = resendVerificationSchema.parse(input);
    const token = await withTransaction(this.db, async (c) => {
      const u = (await c.query<UserRow>('SELECT * FROM users WHERE email=$1 FOR UPDATE', [email]))
        .rows[0];
      if (!u || u.verified_at) return undefined;
      const recent = await c.query(
        "SELECT 1 FROM email_verification_tokens WHERE user_id=$1 AND created_at>now()-interval '1 minute'",
        [u.id],
      );
      if (recent.rowCount) return undefined;
      return this.queueVerification(c, u.id);
    });
    return {
      message: 'If the address is eligible, a verification email will be sent.',
      ...this.preview(token),
    };
  }
  async verifyEmail(input: unknown, requestId: string | null = null) {
    const { token } = verificationSchema.parse(input);
    await withTransaction(this.db, async (c) => {
      const lookup = (
        await c.query<{ user_id: string }>(
          'SELECT user_id FROM email_verification_tokens WHERE token_hash=$1',
          [digest(token)],
        )
      ).rows[0];
      if (!lookup) throw verificationError();
      const user = (
        await c.query<UserRow>('SELECT * FROM users WHERE id=$1 FOR UPDATE', [lookup.user_id])
      ).rows[0]!;
      const proof = (
        await c.query<{ id: string; used_at: Date | null; expires_at: Date }>(
          'SELECT * FROM email_verification_tokens WHERE token_hash=$1 FOR UPDATE',
          [digest(token)],
        )
      ).rows[0];
      if (!proof || proof.used_at || proof.expires_at.getTime() <= Date.now() || user.verified_at)
        throw verificationError();
      await c.query('UPDATE users SET verified_at=now() WHERE id=$1', [user.id]);
      await c.query(
        'UPDATE email_verification_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',
        [user.id],
      );
      await c.query(
        "UPDATE email_outbox SET status='cancelled',lease_until=NULL,lease_token=NULL WHERE user_id=$1 AND status IN ('pending','failed','processing')",
        [user.id],
      );
      await this.audit(c, user.id, 'auth.email_verified', user.id, requestId);
    });
    return { message: 'Email verified. You can sign in.' };
  }
  private async createSession(
    c: PoolClient,
    u: UserRow,
    familyId: string = randomUUID(),
    parentId: string | null = null,
    expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  ): Promise<Session> {
    const refreshToken = opaque(),
      csrfToken = opaque();
    await c.query(
      'INSERT INTO refresh_tokens(user_id,family_id,parent_id,token_hash,csrf_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6)',
      [u.id, familyId, parentId, digest(refreshToken), digest(csrfToken), expiresAt],
    );
    const accessToken = await new SignJWT({ sid: familyId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(u.id)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(this.signingKey);
    return { accessToken, refreshToken, csrfToken, expiresAt, user: publicUser(u) };
  }
  async login(input: unknown, requestId: string | null = null) {
    const { email, password } = loginSchema.parse(input);
    const outcome = await withTransaction(this.db, async (c) => {
      const u = (await c.query<UserRow>('SELECT * FROM users WHERE email=$1 FOR UPDATE', [email]))
        .rows[0];
      const locked = u?.locked_until && u.locked_until.getTime() > Date.now();
      const valid = await verifyPassword(!u || locked ? this.dummyHash : u.password_hash, password);
      if (!u) return { error: credentialsError(), delay: 200 };
      if (locked)
        return {
          error: new ApiError(429, 'ACCOUNT_LOCKED', 'Try signing in again later'),
          delay: 2000,
        };
      if (!valid) {
        const count = (u.locked_until ? 0 : u.failed_login_count) + 1;
        await c.query(
          "UPDATE users SET failed_login_count=$2,locked_until=CASE WHEN $2>=5 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$1",
          [u.id, count],
        );
        await this.audit(c, u.id, 'auth.login_failed', u.id, requestId);
        return { error: credentialsError(), delay: Math.min(2000, 200 * 2 ** (count - 1)) };
      }
      if (!u.verified_at)
        return {
          error: new ApiError(403, 'EMAIL_UNVERIFIED', 'Verify your email before signing in'),
          delay: 0,
        };
      await c.query('UPDATE users SET failed_login_count=0,locked_until=NULL WHERE id=$1', [u.id]);
      const session = await this.createSession(c, u);
      await this.audit(c, u.id, 'auth.login', u.id, requestId);
      return { session, delay: 0 };
    });
    if (outcome.delay) await (this.options.pause ?? pause)(outcome.delay);
    if (outcome.error) throw outcome.error;
    return outcome.session!;
  }
  private checkCsrf(row: RefreshRow, csrf: unknown) {
    if (
      !secretTokenSchema.safeParse(csrf).success ||
      !timingSafeEqual(
        Buffer.from(row.csrf_hash, 'hex'),
        Buffer.from(digest(csrf as string), 'hex'),
      )
    ) {
      throw new ApiError(403, 'CSRF_INVALID', 'Refresh the page and try again');
    }
  }
  private async lockedToken(c: PoolClient, raw: unknown) {
    if (!secretTokenSchema.safeParse(raw).success) throw unauthorized();
    const hash = digest(raw as string);
    const first = (
      await c.query<RefreshRow>('SELECT * FROM refresh_tokens WHERE token_hash=$1', [hash])
    ).rows[0];
    if (!first) throw unauthorized();
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))', [first.family_id]);
    const row = (
      await c.query<RefreshRow>('SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [
        hash,
      ])
    ).rows[0];
    if (!row) throw unauthorized();
    return row;
  }
  async refresh(raw: unknown, csrf: unknown, requestId: string | null = null) {
    const outcome = await withTransaction(this.db, async (c) => {
      const row = await this.lockedToken(c, raw);
      this.checkCsrf(row, csrf);
      if (row.revoked_at || row.expires_at.getTime() <= Date.now()) {
        await c.query(
          'UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE family_id=$1',
          [row.family_id],
        );
        await this.audit(c, row.user_id, 'auth.refresh_reuse_or_expiry', row.user_id, requestId);
        return { revoked: row.family_id };
      }
      const u = (await c.query<UserRow>('SELECT * FROM users WHERE id=$1', [row.user_id])).rows[0];
      if (!u?.verified_at) {
        await c.query(
          'UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE family_id=$1',
          [row.family_id],
        );
        return { revoked: row.family_id };
      }
      await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1', [row.id]);
      return { session: await this.createSession(c, u, row.family_id, row.id, row.expires_at) };
    });
    if (outcome.revoked) {
      this.options.onSessionRevoked?.(outcome.revoked);
      throw unauthorized();
    }
    return outcome.session!;
  }
  async logout(raw: unknown, csrf: unknown, requestId: string | null = null) {
    if (raw === undefined) return;
    const family = await withTransaction(this.db, async (c) => {
      const row = await this.lockedToken(c, raw);
      this.checkCsrf(row, csrf);
      await c.query(
        'UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE family_id=$1',
        [row.family_id],
      );
      await this.audit(c, row.user_id, 'auth.logout', row.user_id, requestId);
      return row.family_id;
    });
    this.options.onSessionRevoked?.(family);
  }
  async authenticate(raw: string): Promise<Actor> {
    let userId: string, sessionId: string;
    try {
      const { payload } = await jwtVerify(raw, this.signingKey, {
        algorithms: ['HS256'],
        issuer,
        audience,
        typ: 'JWT',
        requiredClaims: ['sub', 'sid', 'iat', 'exp', 'jti'],
      });
      userId = uuidSchema.parse(payload.sub);
      sessionId = uuidSchema.parse(payload.sid);
    } catch {
      throw unauthorized();
    }
    const u = (
      await this.db.query<UserRow>(
        'SELECT u.* FROM users u WHERE u.id=$1 AND u.verified_at IS NOT NULL AND EXISTS(SELECT 1 FROM refresh_tokens r WHERE r.user_id=u.id AND r.family_id=$2 AND r.revoked_at IS NULL AND r.expires_at>now())',
        [userId, sessionId],
      )
    ).rows[0];
    if (!u) throw unauthorized();
    return { userId, sessionId, user: publicUser(u) };
  }
  async processEmailQueueOnce() {
    await this.db.query(
      "UPDATE email_outbox SET status='dead_letter',error_code='LEASE_EXHAUSTED',lease_token=NULL,lease_until=NULL WHERE status='processing' AND lease_until<now() AND attempt_count>=5",
    );
    const job = (
      await this.db.query<{
        id: string;
        user_id: string;
        verification_id: string;
        provider: string;
        lease_token: string;
        attempt_count: number;
      }>(`
      UPDATE email_outbox SET status='processing',attempt_count=attempt_count+1,lease_until=now()+interval '2 minutes',lease_token=gen_random_uuid()
      WHERE id=(SELECT id FROM email_outbox WHERE attempt_count<5 AND
        ((status IN ('pending','failed') AND next_attempt_at<=now()) OR (status='processing' AND lease_until<now()))
        ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *
    `)
    ).rows[0];
    if (!job) return false;
    const finish = async (status: string, code: string | null) => {
      await this.db.query(
        `UPDATE email_outbox SET status=$3,error_code=$4,lease_until=NULL,lease_token=NULL,
        next_attempt_at=now()+($5::integer*interval '1 second')
        WHERE id=$1 AND lease_token=$2 AND status='processing'`,
        [job.id, job.lease_token, status, code, Math.min(3600, 30 * 2 ** (job.attempt_count - 1))],
      );
    };
    const proof = (
      await this.db.query<{
        email: string;
        verified_at: Date | null;
        used_at: Date | null;
        expires_at: Date;
        token_hash: string;
      }>(
        'SELECT u.email,u.verified_at,t.used_at,t.expires_at,t.token_hash FROM email_verification_tokens t JOIN users u ON u.id=t.user_id WHERE t.id=$1 AND t.user_id=$2',
        [job.verification_id, job.user_id],
      )
    ).rows[0];
    if (!proof || proof.verified_at || proof.used_at || proof.expires_at.getTime() <= Date.now()) {
      await finish('cancelled', 'PROOF_INACTIVE');
      return true;
    }
    const token = this.verificationToken(job.verification_id, job.user_id);
    if (digest(token) !== proof.token_hash || job.provider !== this.sender.provider) {
      await finish('dead_letter', 'CONFIG_CHANGED');
      return true;
    }
    try {
      await this.sender.sendVerification(proof.email, this.verificationUrl(token));
      await finish('sent', null);
    } catch {
      await finish(job.attempt_count >= 5 ? 'dead_letter' : 'failed', 'PROVIDER_FAILURE');
    }
    return true;
  }
}
