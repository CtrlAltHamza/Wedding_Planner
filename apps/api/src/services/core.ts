import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  uuidSchema,
  paginationSchema,
  weddingCreateSchema,
  weddingPatchSchema,
  eventCreateSchema,
  eventPatchSchema,
  guestCreateSchema,
  guestPatchSchema,
  taskCreateSchema,
  taskPatchSchema,
  vendorCreateSchema,
  vendorPatchSchema,
  eventGuestSchema,
  invitationSchema,
  invitationAcceptSchema,
} from '@wedding-planner/shared';
import type { ZodType } from 'zod';
import type { AppConfig } from '../config.js';
import { ApiError } from '../errors.js';
import { withTransaction } from '../db.js';
import { encryptPhone, decryptPhone, phoneHash } from '../phone.js';
import { AuthorizationService } from './authorization.js';

export type Collection = 'events' | 'guests' | 'tasks' | 'vendors';
type Data = Record<string, unknown>;
interface Spec {
  table: Collection;
  create: ZodType;
  patch: ZodType;
  fields: Record<string, string>;
  name: string;
  sorts: Record<string, string>;
  status?: { column: string; values: string[] };
}
const specs: Record<Collection, Spec> = {
  events: {
    table: 'events',
    create: eventCreateSchema,
    patch: eventPatchSchema,
    fields: {
      name: 'name',
      type: 'type',
      startsAt: 'starts_at',
      endsAt: 'ends_at',
      timezone: 'timezone',
      venue: 'venue',
      address: 'address',
    },
    name: 'name',
    sorts: { name: 'name', createdAt: 'created_at', startsAt: 'starts_at' },
  },
  guests: {
    table: 'guests',
    create: guestCreateSchema,
    patch: guestPatchSchema,
    fields: { name: 'name', partySize: 'party_size', rsvpStatus: 'rsvp_status' },
    name: 'name',
    sorts: { name: 'name', createdAt: 'created_at' },
    status: { column: 'rsvp_status', values: ['pending', 'accepted', 'declined', 'tentative'] },
  },
  tasks: {
    table: 'tasks',
    create: taskCreateSchema,
    patch: taskPatchSchema,
    fields: {
      title: 'title',
      eventId: 'event_id',
      assignedTo: 'assigned_to',
      status: 'status',
      dueAt: 'due_at',
    },
    name: 'title',
    sorts: { name: 'title', createdAt: 'created_at', dueAt: 'due_at' },
    status: { column: 'status', values: ['todo', 'in_progress', 'done', 'blocked'] },
  },
  vendors: {
    table: 'vendors',
    create: vendorCreateSchema,
    patch: vendorPatchSchema,
    fields: { name: 'name', category: 'category', email: 'email', notes: 'notes' },
    name: 'name',
    sorts: { name: 'name', createdAt: 'created_at' },
    status: {
      column: 'category',
      values: ['food', 'hall', 'decor', 'photography', 'transport', 'attire', 'other'],
    },
  },
};
const missing = () => new ApiError(404, 'NOT_FOUND', 'The requested record was not found');
const bad = (message: string) => new ApiError(400, 'INVALID_VALUE', message);
const sha = (token: string) => createHash('sha256').update(token).digest('hex');
export class CoreService {
  constructor(
    private readonly db: Pool,
    private readonly access: AuthorizationService,
    private readonly config: AppConfig,
  ) {}
  private dto(row: Data, weddingId?: string) {
    const out: Data = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === 'phone_hash') continue;
      if (key === 'phone_ciphertext') {
        out.phone = value
          ? decryptPhone(String(value), weddingId!, this.config.phoneEncryptionKey)
          : null;
        continue;
      }
      out[key.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase())] = value;
    }
    return out;
  }
  private async audit(
    c: PoolClient,
    weddingId: string,
    actorId: string,
    action: string,
    kind: string,
    id: string,
    requestId: string | null,
  ) {
    await c.query(
      'INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id,request_id) VALUES($1,$2,$3,$4,$5,$6)',
      [weddingId, actorId, action, kind, id, requestId],
    );
  }
  private mapped(kind: Collection, data: Data, weddingId: string) {
    const result: Data = {};
    for (const [field, column] of Object.entries(specs[kind].fields))
      if (Object.hasOwn(data, field)) result[column] = data[field];
    if ((kind === 'guests' || kind === 'vendors') && Object.hasOwn(data, 'phone')) {
      result.phone_ciphertext = data.phone
        ? encryptPhone(String(data.phone), weddingId, this.config.phoneEncryptionKey)
        : null;
      if (kind === 'guests')
        result.phone_hash = phoneHash(
          String(data.phone),
          weddingId,
          this.config.phoneEncryptionKey,
        );
    }
    if (kind === 'guests') {
      if (Object.hasOwn(data, 'consent')) {
        result.consent_given_at = data.consent ? new Date() : null;
        result.consent_source = data.consent ? data.consentSource : null;
      } else if (Object.hasOwn(data, 'consentSource'))
        throw bad('Change consent and its evidence together');
    }
    return result;
  }
  async dashboard(weddingId: string, actorId: string) {
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const byStatus = (
        await c.query<{ status: string; guests: number; people: number }>(
          'SELECT rsvp_status AS status,count(*)::int AS guests,COALESCE(sum(party_size),0)::int AS people FROM guests WHERE wedding_id=$1 GROUP BY rsvp_status',
          [weddingId],
        )
      ).rows;
      const consented = (
        await c.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM guests WHERE wedding_id=$1 AND consent_given_at IS NOT NULL',
          [weddingId],
        )
      ).rows[0]!.n;
      const tasks = (
        await c.query<{ total: number; done: number }>(
          "SELECT count(*)::int AS total,count(*) FILTER(WHERE status='done')::int AS done FROM tasks WHERE wedding_id=$1",
          [weddingId],
        )
      ).rows[0]!;
      const nextTasks = (
        await c.query(
          "SELECT * FROM tasks WHERE wedding_id=$1 AND status<>'done' ORDER BY due_at NULLS LAST,id LIMIT 5",
          [weddingId],
        )
      ).rows;
      const events = (
        await c.query<{ n: number }>('SELECT count(*)::int AS n FROM events WHERE wedding_id=$1', [
          weddingId,
        ])
      ).rows[0]!.n;
      const nextEvents = (
        await c.query(
          'SELECT * FROM events WHERE wedding_id=$1 AND starts_at>=now() ORDER BY starts_at,id LIMIT 5',
          [weddingId],
        )
      ).rows;
      const vendors = (
        await c.query<{ n: number }>('SELECT count(*)::int AS n FROM vendors WHERE wedding_id=$1', [
          weddingId,
        ])
      ).rows[0]!.n;
      return {
        guests: {
          total: byStatus.reduce((n, row) => n + row.guests, 0),
          people: byStatus.reduce((n, row) => n + row.people, 0),
          consented,
          byStatus,
        },
        tasks: { ...tasks, upcoming: nextTasks.map((row) => this.dto(row)) },
        events: { total: events, upcoming: nextEvents.map((row) => this.dto(row)) },
        vendors: { total: vendors },
      };
    });
  }
  async listWeddings(actorId: string, input: unknown) {
    const p = paginationSchema.parse(input);
    if (!['createdAt', 'name'].includes(p.sort) || p.status)
      throw bad('Unsupported wedding filter or sort');
    const order = p.sort === 'name' ? 'w.name' : 'w.created_at';
    const direction = p.direction === 'asc' ? 'ASC' : 'DESC';
    const values = [actorId, p.search];
    const where =
      'FROM weddings w JOIN wedding_members m ON m.wedding_id=w.id WHERE m.user_id=$1 AND position(lower($2) in lower(w.name))>0';
    const total = (
      await this.db.query<{ total: number }>('SELECT count(*)::int AS total ' + where, values)
    ).rows[0]!.total;
    const rows = (
      await this.db.query(
        'SELECT w.*,m.role ' +
          where +
          ' ORDER BY ' +
          order +
          ' ' +
          direction +
          ',w.id LIMIT $3 OFFSET $4',
        [...values, p.limit, p.offset],
      )
    ).rows;
    return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
  }
  async createWedding(actorId: string, input: unknown, requestId: string | null = null) {
    const d = weddingCreateSchema.parse(input);
    return withTransaction(this.db, async (c) => {
      const row = (
        await c.query(
          'INSERT INTO weddings(created_by,name,wedding_date,timezone,currency,total_budget_minor) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
          [actorId, d.name, d.weddingDate, d.timezone, d.currency, d.totalBudgetMinor],
        )
      ).rows[0]!;
      await c.query("INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,'owner')", [
        row.id,
        actorId,
      ]);
      await this.audit(c, row.id, actorId, 'wedding.created', 'wedding', row.id, requestId);
      return { ...this.dto(row), role: 'owner' };
    });
  }
  async getWedding(weddingId: string, actorId: string) {
    return this.access.withRole(weddingId, actorId, 'viewer', async (c, role) => {
      const row = (await c.query('SELECT * FROM weddings WHERE id=$1', [weddingId])).rows[0]!;
      return { ...this.dto(row), role };
    });
  }
  async updateWedding(
    weddingId: string,
    actorId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const d = weddingPatchSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const old = (await c.query('SELECT * FROM weddings WHERE id=$1', [weddingId])).rows[0]!;
      if (
        d.currency &&
        d.currency !== old.currency &&
        (await c.query('SELECT 1 FROM expenses WHERE wedding_id=$1 LIMIT 1', [weddingId])).rowCount
      )
        throw new ApiError(
          409,
          'CURRENCY_IN_USE',
          'Currency cannot change after expenses are recorded',
        );
      const fields: Data = {
        name: d.name,
        wedding_date: d.weddingDate,
        timezone: d.timezone,
        currency: d.currency,
        total_budget_minor: d.totalBudgetMinor,
      };
      const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
      const row = (
        await c.query(
          'UPDATE weddings SET ' +
            entries.map(([key], i) => key + '=$' + (i + 2)).join(',') +
            ' WHERE id=$1 RETURNING *',
          [weddingId, ...entries.map(([, v]) => v)],
        )
      ).rows[0]!;
      await this.audit(c, weddingId, actorId, 'wedding.updated', 'wedding', weddingId, requestId);
      return this.dto(row);
    });
  }
  async deleteWedding(weddingId: string, actorId: string, requestId: string | null = null) {
    return this.access.withRole(weddingId, actorId, 'owner', async (c) => {
      await this.audit(c, weddingId, actorId, 'wedding.deleted', 'wedding', weddingId, requestId);
      await c.query('DELETE FROM expenses WHERE wedding_id=$1', [weddingId]);
      await c.query('DELETE FROM weddings WHERE id=$1', [weddingId]);
    });
  }
  async list(kind: Collection, weddingId: string, actorId: string, input: unknown) {
    const p = paginationSchema.parse(input),
      spec = specs[kind];
    const order = spec.sorts[p.sort];
    if (!order) throw bad('Unsupported sort');
    if (p.status && (!spec.status || !spec.status.values.includes(p.status)))
      throw bad('Unsupported filter');
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      // Identifiers come exclusively from the static specs above; all values are bound.
      const where =
        ' WHERE wedding_id=$1 AND position(lower($2) in lower(' +
        spec.name +
        '))>0' +
        (p.status ? ' AND ' + spec.status!.column + '=$3' : '');
      const values: unknown[] = [weddingId, p.search];
      if (p.status) values.push(p.status);
      const total = (
        await c.query<{ total: number }>(
          'SELECT count(*)::int AS total FROM ' + spec.table + where,
          values,
        )
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT * FROM ' +
            spec.table +
            where +
            ' ORDER BY ' +
            order +
            (p.direction === 'asc' ? ' ASC' : ' DESC') +
            ' NULLS LAST,id LIMIT $' +
            (values.length + 1) +
            ' OFFSET $' +
            (values.length + 2),
          [...values, p.limit, p.offset],
        )
      ).rows;
      return {
        items: rows.map((r) => this.dto(r, weddingId)),
        total,
        limit: p.limit,
        offset: p.offset,
      };
    });
  }
  async get(kind: Collection, weddingId: string, actorId: string, id: string) {
    uuidSchema.parse(id);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const row = (
        await c.query('SELECT * FROM ' + specs[kind].table + ' WHERE wedding_id=$1 AND id=$2', [
          weddingId,
          id,
        ])
      ).rows[0];
      if (!row) throw missing();
      return this.dto(row, weddingId);
    });
  }
  async create(
    kind: Collection,
    weddingId: string,
    actorId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const data = specs[kind].create.parse(input) as Data;
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const fields = { wedding_id: weddingId, ...this.mapped(kind, data, weddingId) },
        entries = Object.entries(fields);
      const row = (
        await c.query(
          'INSERT INTO ' +
            specs[kind].table +
            '(' +
            entries.map(([k]) => k).join(',') +
            ') VALUES(' +
            entries.map((_, i) => '$' + (i + 1)).join(',') +
            ') RETURNING *',
          entries.map(([, v]) => v),
        )
      ).rows[0]!;
      await this.audit(c, weddingId, actorId, kind + '.created', kind, row.id, requestId);
      return this.dto(row, weddingId);
    });
  }
  async update(
    kind: Collection,
    weddingId: string,
    actorId: string,
    id: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    const data = specs[kind].patch.parse(input) as Data;
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const old = (
        await c.query(
          'SELECT * FROM ' + specs[kind].table + ' WHERE wedding_id=$1 AND id=$2 FOR UPDATE',
          [weddingId, id],
        )
      ).rows[0];
      if (!old) throw missing();
      if (kind === 'events')
        eventCreateSchema.parse({
          name: old.name,
          type: old.type,
          startsAt: old.starts_at.toISOString(),
          endsAt: old.ends_at?.toISOString() ?? null,
          timezone: old.timezone,
          venue: old.venue,
          address: old.address,
          ...data,
        });
      if (
        kind === 'guests' &&
        data.phone &&
        !Object.hasOwn(data, 'consent') &&
        data.phone !== decryptPhone(old.phone_ciphertext, weddingId, this.config.phoneEncryptionKey)
      ) {
        data.consent = false;
        data.consentSource = null;
      }
      const entries = Object.entries(this.mapped(kind, data, weddingId));
      const row = (
        await c.query(
          'UPDATE ' +
            specs[kind].table +
            ' SET ' +
            entries.map(([k], i) => k + '=$' + (i + 3)).join(',') +
            ' WHERE wedding_id=$1 AND id=$2 RETURNING *',
          [weddingId, id, ...entries.map(([, v]) => v)],
        )
      ).rows[0]!;
      await this.audit(c, weddingId, actorId, kind + '.updated', kind, id, requestId);
      return this.dto(row, weddingId);
    });
  }
  async remove(
    kind: Collection,
    weddingId: string,
    actorId: string,
    id: string,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const result = await c.query(
        'DELETE FROM ' + specs[kind].table + ' WHERE wedding_id=$1 AND id=$2 RETURNING id',
        [weddingId, id],
      );
      if (!result.rowCount) throw missing();
      await this.audit(c, weddingId, actorId, kind + '.deleted', kind, id, requestId);
    });
  }
  async assignGuest(
    weddingId: string,
    actorId: string,
    eventId: string,
    guestId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(eventId);
    uuidSchema.parse(guestId);
    const d = eventGuestSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const row = (
        await c.query(
          'INSERT INTO event_guests(wedding_id,event_id,guest_id,rsvp_status) VALUES($1,$2,$3,$4) ON CONFLICT(event_id,guest_id) DO UPDATE SET rsvp_status=EXCLUDED.rsvp_status RETURNING *',
          [weddingId, eventId, guestId, d.rsvpStatus],
        )
      ).rows[0]!;
      await this.audit(
        c,
        weddingId,
        actorId,
        'event_guest.assigned',
        'event_guest',
        row.id,
        requestId,
      );
      return this.dto(row);
    });
  }
  async unassignGuest(
    weddingId: string,
    actorId: string,
    eventId: string,
    guestId: string,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(eventId);
    uuidSchema.parse(guestId);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const row = (
        await c.query(
          'DELETE FROM event_guests WHERE wedding_id=$1 AND event_id=$2 AND guest_id=$3 RETURNING id',
          [weddingId, eventId, guestId],
        )
      ).rows[0];
      if (!row) throw missing();
      await this.audit(
        c,
        weddingId,
        actorId,
        'event_guest.removed',
        'event_guest',
        row.id,
        requestId,
      );
    });
  }
  async eventGuests(weddingId: string, actorId: string, eventId: string, input: unknown) {
    uuidSchema.parse(eventId);
    const p = paginationSchema.parse(input);
    if (
      !['createdAt', 'name'].includes(p.sort) ||
      (p.status && !['pending', 'accepted', 'declined', 'tentative'].includes(p.status))
    )
      throw bad('Unsupported guest filter or sort');
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      if (
        !(await c.query('SELECT 1 FROM events WHERE wedding_id=$1 AND id=$2', [weddingId, eventId]))
          .rowCount
      )
        throw missing();
      const where =
        ' FROM event_guests eg JOIN guests g ON g.wedding_id=eg.wedding_id AND g.id=eg.guest_id WHERE eg.wedding_id=$1 AND eg.event_id=$2 AND position(lower($3) in lower(g.name))>0 AND ($4::text IS NULL OR eg.rsvp_status=$4)';
      const values = [weddingId, eventId, p.search, p.status ?? null];
      const total = (
        await c.query<{ total: number }>('SELECT count(*)::int AS total' + where, values)
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT g.*,eg.rsvp_status AS event_rsvp_status' +
            where +
            ' ORDER BY ' +
            (p.sort === 'name' ? 'g.name' : 'g.created_at') +
            (p.direction === 'asc' ? ' ASC' : ' DESC') +
            ',g.id LIMIT $5 OFFSET $6',
          [...values, p.limit, p.offset],
        )
      ).rows;
      return {
        items: rows.map((r) => this.dto(r, weddingId)),
        total,
        limit: p.limit,
        offset: p.offset,
      };
    });
  }
  async members(weddingId: string, actorId: string, input: unknown) {
    const p = paginationSchema.parse(input);
    if (!['createdAt', 'name'].includes(p.sort) || p.status)
      throw bad('Unsupported member filter or sort');
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const where =
        ' FROM wedding_members m JOIN users u ON u.id=m.user_id WHERE m.wedding_id=$1 AND position(lower($2) in lower(u.display_name))>0';
      const values = [weddingId, p.search];
      const total = (
        await c.query<{ total: number }>('SELECT count(*)::int AS total' + where, values)
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT m.id,m.user_id,m.role,m.created_at,u.display_name,u.email' +
            where +
            ' ORDER BY ' +
            (p.sort === 'name' ? 'u.display_name' : 'm.created_at') +
            (p.direction === 'asc' ? ' ASC' : ' DESC') +
            ',m.id LIMIT $3 OFFSET $4',
          [...values, p.limit, p.offset],
        )
      ).rows;
      return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
    });
  }
  async invite(
    weddingId: string,
    actorId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const d = invitationSchema.parse(input),
      token = randomBytes(32).toString('base64url');
    return this.access.withRole(weddingId, actorId, 'owner', async (c) => {
      await c.query(
        "UPDATE invitations SET status='revoked' WHERE wedding_id=$1 AND email=$2 AND status='pending' AND expires_at<=now()",
        [weddingId, d.email],
      );
      const row = (
        await c.query(
          "INSERT INTO invitations(wedding_id,invited_by,email,role,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '7 days') RETURNING id,email,role,status,expires_at",
          [weddingId, actorId, d.email, d.role, sha(token)],
        )
      ).rows[0]!;
      await this.audit(
        c,
        weddingId,
        actorId,
        'invitation.created',
        'invitation',
        row.id,
        requestId,
      );
      const url = new URL('/accept-invitation', this.config.webOrigins[0]!);
      url.hash = new URLSearchParams({ token }).toString();
      return { ...this.dto(row), invitationUrl: url.toString() };
    });
  }
  async invitations(weddingId: string, actorId: string, input: unknown) {
    const p = paginationSchema.parse(input);
    if (p.sort !== 'createdAt' || p.status) throw bad('Unsupported invitation filter or sort');
    return this.access.withRole(weddingId, actorId, 'owner', async (c) => {
      const total = (
        await c.query<{ total: number }>(
          'SELECT count(*)::int AS total FROM invitations WHERE wedding_id=$1 AND position(lower($2) in lower(email))>0',
          [weddingId, p.search],
        )
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT id,email,role,status,expires_at,accepted_at,created_at FROM invitations WHERE wedding_id=$1 AND position(lower($2) in lower(email))>0 ORDER BY created_at ' +
            (p.direction === 'asc' ? 'ASC' : 'DESC') +
            ',id LIMIT $3 OFFSET $4',
          [weddingId, p.search, p.limit, p.offset],
        )
      ).rows;
      return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
    });
  }
  async revokeInvitation(
    weddingId: string,
    actorId: string,
    id: string,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    return this.access.withRole(weddingId, actorId, 'owner', async (c) => {
      const row = (
        await c.query(
          "UPDATE invitations SET status='revoked' WHERE wedding_id=$1 AND id=$2 AND status='pending' RETURNING id",
          [weddingId, id],
        )
      ).rows[0];
      if (!row) throw missing();
      await this.audit(c, weddingId, actorId, 'invitation.revoked', 'invitation', id, requestId);
    });
  }
  async acceptInvitation(actorId: string, input: unknown, requestId: string | null = null) {
    const { token } = invitationAcceptSchema.parse(input);
    return withTransaction(this.db, async (c) => {
      const lookup = (
        await c.query<{ wedding_id: string }>(
          'SELECT wedding_id FROM invitations WHERE token_hash=$1',
          [sha(token)],
        )
      ).rows[0];
      if (!lookup) throw missing();
      await c.query('SELECT id FROM weddings WHERE id=$1 FOR UPDATE', [lookup.wedding_id]);
      const row = (
        await c.query(
          "SELECT i.* FROM invitations i JOIN users u ON u.email=i.email WHERE i.token_hash=$1 AND u.id=$2 AND u.verified_at IS NOT NULL AND i.status='pending' AND i.expires_at>now() FOR UPDATE OF i",
          [sha(token), actorId],
        )
      ).rows[0];
      if (!row) throw missing();
      await c.query(
        'INSERT INTO wedding_members(wedding_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT(wedding_id,user_id) DO NOTHING',
        [row.wedding_id, actorId, row.role],
      );
      await c.query("UPDATE invitations SET status='accepted',accepted_at=now() WHERE id=$1", [
        row.id,
      ]);
      await this.audit(
        c,
        row.wedding_id,
        actorId,
        'invitation.accepted',
        'invitation',
        row.id,
        requestId,
      );
      return { weddingId: row.wedding_id };
    });
  }
}
