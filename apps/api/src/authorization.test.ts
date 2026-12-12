import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase, withTransaction } from './db.js';
import { createApp } from './app.js';
import { AuthService } from './services/auth.js';
import { AuthorizationService } from './services/authorization.js';
import { MockEmailSender } from './services/email.js';
import { hashPassword } from './services/passwords.js';
import { testConfig } from '../test/config.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (process.env.CI && !testUrl) throw new Error('CI requires TEST_DATABASE_URL');
if (testUrl && (process.env.NODE_ENV !== 'test' || !new URL(testUrl).pathname.endsWith('_test')))
  throw new Error('RBAC requires an isolated *_test database');
describe.skipIf(!testUrl)('wedding membership and role boundaries', () => {
  const db = createDatabase(testUrl!);
  const config = testConfig({ DATABASE_URL: testUrl });
  const access = new AuthorizationService(db);
  let auth: AuthService, app: ReturnType<typeof createApp>, hash: string;
  let f: {
    wedding: string;
    other: string;
    owner: string;
    editor: string;
    viewer: string;
    outsider: string;
    tokens: Record<string, string>;
  };
  const password = 'Synthetic9!Planner';
  beforeAll(async () => {
    hash = await hashPassword(password);
    auth = await AuthService.create(db, config, new MockEmailSender(), { pause: async () => {} });
    app = createApp({ config, database: db, authService: auth, authorization: access });
  });
  beforeEach(async () => {
    const data = await withTransaction(db, async (c) => {
      const ids: string[] = [];
      for (let i = 0; i < 4; i++)
        ids.push(
          (
            await c.query<{ id: string }>(
              'INSERT INTO users(email,display_name,password_hash,verified_at) VALUES($1,$2,$3,now()) RETURNING id',
              [randomUUID() + '@example.test', 'Synthetic member', hash],
            )
          ).rows[0]!.id,
        );
      const weddings: string[] = [];
      for (const owner of [ids[0]!, ids[3]!]) {
        const w = (
          await c.query<{ id: string }>(
            'INSERT INTO weddings(created_by,name,wedding_date) VALUES($1,$2,$3) RETURNING id',
            [owner, 'Synthetic wedding', '2027-06-01'],
          )
        ).rows[0]!.id;
        await c.query(
          "INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'owner')",
          [w, owner],
        );
        weddings.push(w);
      }
      await c.query(
        "INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'editor'),($1,$3,'viewer')",
        [weddings[0], ids[1], ids[2]],
      );
      return {
        wedding: weddings[0]!,
        other: weddings[1]!,
        owner: ids[0]!,
        editor: ids[1]!,
        viewer: ids[2]!,
        outsider: ids[3]!,
      };
    });
    const tokens: Record<string, string> = {};
    for (const id of [data.owner, data.editor, data.viewer, data.outsider]) {
      const u = (await db.query<{ email: string }>('SELECT email FROM users WHERE id=$1', [id]))
        .rows[0]!;
      tokens[id] = (await auth.login({ email: u.email, password })).accessToken;
    }
    f = { ...data, tokens };
  });
  afterAll(() => db.end());
  const url = () => '/api/weddings/' + f.wedding;
  it('loads current roles and rejects missing, malformed and cross-wedding access', async () => {
    for (const [user, role] of [
      [f.owner, 'owner'],
      [f.editor, 'editor'],
      [f.viewer, 'viewer'],
    ]) {
      const r = await request(app)
        .get(url() + '/access')
        .auth(f.tokens[user!]!, { type: 'bearer' });
      expect(r.status).toBe(200);
      expect(r.body.role).toBe(role);
    }
    expect((await request(app).get(url() + '/access')).status).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/weddings/invalid/access')
          .auth(f.tokens[f.owner]!, { type: 'bearer' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get(url() + '/access')
          .auth(f.tokens[f.outsider]!, { type: 'bearer' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get('/api/weddings/' + f.other + '/access')
          .auth(f.tokens[f.owner]!, { type: 'bearer' })
      ).status,
    ).toBe(404);
    await expect(access.requireRole(randomUUID(), f.owner)).rejects.toMatchObject({ status: 404 });
    await expect(access.requireRole(f.wedding, f.viewer, 'editor')).rejects.toMatchObject({
      status: 403,
    });
    expect(await access.requireRole(f.wedding, f.editor, 'editor')).toBe('editor');
  });
  it('permits only owners to change/remove members and rejects cross-wedding target IDs', async () => {
    for (const user of [f.editor, f.viewer, f.outsider]) {
      const status = user === f.outsider ? 404 : 403;
      expect(
        (
          await request(app)
            .patch(url() + '/members/' + f.viewer)
            .auth(f.tokens[user]!, { type: 'bearer' })
            .send({ role: 'editor' })
        ).status,
      ).toBe(status);
      expect(
        (
          await request(app)
            .delete(url() + '/members/' + f.viewer)
            .auth(f.tokens[user]!, { type: 'bearer' })
        ).status,
      ).toBe(status);
    }
    expect(
      (
        await request(app)
          .patch(url() + '/members/' + f.outsider)
          .auth(f.tokens[f.owner]!, { type: 'bearer' })
          .send({ role: 'viewer' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(url() + '/members/' + f.viewer)
          .auth(f.tokens[f.owner]!, { type: 'bearer' })
          .send({ role: 'administrator' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(url() + '/members/' + f.viewer)
          .auth(f.tokens[f.owner]!, { type: 'bearer' })
          .send({ role: 'editor', email: 'injected@example.test' })
      ).status,
    ).toBe(400);
  });
  it('applies changes immediately and audits role changes and removals without personal data', async () => {
    let r = await request(app)
      .patch(url() + '/members/' + f.viewer)
      .auth(f.tokens[f.owner]!, { type: 'bearer' })
      .send({ role: 'editor' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ userId: f.viewer, role: 'editor' });
    expect(await access.requireRole(f.wedding, f.viewer, 'editor')).toBe('editor');
    r = await request(app)
      .delete(url() + '/members/' + f.viewer)
      .auth(f.tokens[f.owner]!, { type: 'bearer' });
    expect(r.status).toBe(204);
    expect(
      (
        await request(app)
          .get(url() + '/access')
          .auth(f.tokens[f.viewer]!, { type: 'bearer' })
      ).status,
    ).toBe(404);
    const rows = (
      await db.query(
        'SELECT action,metadata,request_id FROM audit_logs WHERE wedding_id=$1 ORDER BY created_at',
        [f.wedding],
      )
    ).rows;
    expect(rows.map((r) => r.action)).toEqual(['member.role_changed', 'member.removed']);
    expect(rows.map((r) => r.metadata)).toEqual([{ role: 'editor' }, {}]);
    expect(rows[0]!.request_id).toMatch(/^[a-f0-9-]{36}$/);
  });
  it('prevents removal or demotion of the last owner, while allowing owner promotion', async () => {
    await expect(access.removeMember(f.wedding, f.owner, f.owner)).rejects.toMatchObject({
      code: 'LAST_OWNER',
    });
    await expect(
      access.setMemberRole(f.wedding, f.owner, f.owner, { role: 'viewer' }),
    ).rejects.toMatchObject({ code: 'LAST_OWNER' });
    await access.setMemberRole(f.wedding, f.owner, f.viewer, { role: 'owner' });
    await access.setMemberRole(f.wedding, f.owner, f.owner, { role: 'editor' });
    await expect(
      access.setMemberRole(f.wedding, f.owner, f.viewer, { role: 'viewer' }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await access.requireRole(f.wedding, f.viewer, 'owner')).toBe('owner');
  });
  it('preserves one owner during simultaneous self-demotions', async () => {
    await access.setMemberRole(f.wedding, f.owner, f.viewer, { role: 'owner' });
    const results = await Promise.allSettled([
      access.setMemberRole(f.wedding, f.owner, f.owner, { role: 'viewer' }),
      access.setMemberRole(f.wedding, f.viewer, f.viewer, { role: 'viewer' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM wedding_members WHERE wedding_id=$1 AND role='owner'",
          [f.wedding],
        )
      ).rows[0]!.n,
    ).toBe(1);
  });
  it('preserves one owner during simultaneous self-removals', async () => {
    await access.setMemberRole(f.wedding, f.owner, f.viewer, { role: 'owner' });
    const results = await Promise.allSettled([
      access.removeMember(f.wedding, f.owner, f.owner),
      access.removeMember(f.wedding, f.viewer, f.viewer),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM wedding_members WHERE wedding_id=$1 AND role='owner'",
          [f.wedding],
        )
      ).rows[0]!.n,
    ).toBe(1);
  });
  it('rolls back domain work on failure and validates identifiers before database access', async () => {
    await expect(
      access.withRole(f.wedding, f.editor, 'editor', async (c) => {
        await c.query('UPDATE weddings SET name=$2 WHERE id=$1', [f.wedding, 'Must roll back']);
        throw new Error('synthetic failure');
      }),
    ).rejects.toThrow('synthetic failure');
    expect(
      (await db.query('SELECT name FROM weddings WHERE id=$1', [f.wedding])).rows[0]!.name,
    ).toBe('Synthetic wedding');
    await expect(access.requireRole("' OR 1=1 --", f.owner)).rejects.toThrow();
    await expect(access.removeMember(f.wedding, f.owner, 'invalid')).rejects.toThrow();
  });
});
