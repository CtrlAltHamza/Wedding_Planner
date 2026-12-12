import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import {
  uuidSchema,
  reminderCreateSchema,
  reminderListSchema,
  notificationListSchema,
} from '@wedding-planner/shared';
import type { AppConfig } from '../config.js';
import { withTransaction } from '../db.js';
import { ApiError } from '../errors.js';
import { decryptPhone } from '../phone.js';
import { AuthorizationService } from './authorization.js';
import type { NotificationProvider } from './notification-provider.js';
import { ProviderError } from './notification-provider.js';

const missing = () =>
  new ApiError(404, 'NOT_FOUND', 'The requested reminder or event was not found');
type EventRow = { name: string; starts_at: Date; timezone: string; venue: string };
const statusSchema = z.object({
  id: z.string().min(1).max(240),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  timestamp: z.string().regex(/^[0-9]{1,12}$/),
});
const webhookSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.string(),
              value: z.object({
                metadata: z.object({ phone_number_id: z.string() }).optional(),
                statuses: z.array(statusSchema).max(100).optional(),
              }),
            }),
          )
          .max(20),
      }),
    )
    .max(20),
});
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
export class ReminderService {
  constructor(
    private readonly db: Pool,
    private readonly access: AuthorizationService,
    private readonly config: AppConfig,
    private readonly provider: NotificationProvider,
  ) {}
  private dto(row: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key.replace(/_([a-z])/g, (_m, l: string) => l.toUpperCase()),
        value,
      ]),
    );
  }
  private async audit(
    c: PoolClient,
    weddingId: string,
    actorId: string,
    action: string,
    id: string,
    requestId: string | null,
  ) {
    await c.query(
      "INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id,request_id) VALUES($1,$2,$3,'reminder',$4,$5)",
      [weddingId, actorId, action, id, requestId],
    );
  }
  private async event(c: PoolClient, weddingId: string, id: string) {
    const event = (
      await c.query<EventRow>(
        'SELECT name,starts_at,timezone,venue FROM events WHERE wedding_id=$1 AND id=$2',
        [weddingId, id],
      )
    ).rows[0];
    if (!event) throw missing();
    return event;
  }
  private when(e: EventRow) {
    return (
      new Intl.DateTimeFormat('en-GB', {
        timeZone: e.timezone,
        dateStyle: 'full',
        timeStyle: 'short',
      }).format(e.starts_at) +
      ' (' +
      e.timezone +
      ')'
    );
  }
  async preview(weddingId: string, actorId: string, eventId: string) {
    uuidSchema.parse(eventId);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const e = await this.event(c, weddingId, eventId);
      const eligible = (
        await c.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM event_guests eg JOIN guests g ON g.wedding_id=eg.wedding_id AND g.id=eg.guest_id WHERE eg.wedding_id=$1 AND eg.event_id=$2 AND g.consent_given_at IS NOT NULL AND eg.rsvp_status<>'declined'",
          [weddingId, eventId],
        )
      ).rows[0]!.n;
      return {
        provider: this.provider.name,
        simulated: this.provider.name === 'mock',
        templateName: this.config.metaTemplateName,
        templateVersion: '1',
        eligibleGuests: eligible,
        message:
          'Hello Guest, a reminder for ' +
          e.name +
          ' on ' +
          this.when(e) +
          '. ' +
          (e.venue || 'Venue to be confirmed'),
      };
    });
  }
  async create(
    weddingId: string,
    actorId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const d = reminderCreateSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const e = await this.event(c, weddingId, d.eventId),
        now = Date.now();
      const dates = d.scheduledAt
        ? [new Date(d.scheduledAt)]
        : [...new Set(d.offsetMinutes ?? [10080, 1440, 120])].map(
            (n) => new Date(e.starts_at.getTime() - n * 60000),
          );
      const future = dates.filter((date) => date.getTime() > now && date < e.starts_at);
      if (!future.length || (d.scheduledAt && future.length !== dates.length))
        throw new ApiError(400, 'SCHEDULE_INVALID', 'Choose a future time before the event');
      const items = [];
      for (const date of future) {
        const row = (
          await c.query(
            "INSERT INTO reminders(wedding_id,event_id,created_by,scheduled_at,provider,template_name,template_version,template_language) VALUES($1,$2,$3,$4,$5,$6,'1',$7) RETURNING id,event_id,scheduled_at,provider,template_name,template_version,template_language,status,created_at",
            [
              weddingId,
              d.eventId,
              actorId,
              date,
              this.provider.name,
              this.config.metaTemplateName,
              this.config.metaTemplateLanguage,
            ],
          )
        ).rows[0]!;
        await this.audit(c, weddingId, actorId, 'reminder.created', row.id, requestId);
        items.push(this.dto(row));
      }
      return { items, simulated: this.provider.name === 'mock' };
    });
  }
  async list(weddingId: string, actorId: string, input: unknown) {
    const p = reminderListSchema.parse(input);
    if (p.search) throw new ApiError(400, 'INVALID_VALUE', 'Reminder search is not supported');
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const where =
          ' FROM reminders WHERE wedding_id=$1 AND ($2::uuid IS NULL OR event_id=$2) AND ($3::text IS NULL OR status=$3)',
        values = [weddingId, p.eventId ?? null, p.status ?? null];
      const total = (
        await c.query<{ total: number }>('SELECT count(*)::int AS total' + where, values)
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT id,event_id,scheduled_at,provider,template_name,template_version,template_language,status,created_at' +
            where +
            ' ORDER BY created_at ' +
            (p.direction === 'asc' ? 'ASC' : 'DESC') +
            ',id LIMIT $4 OFFSET $5',
          [...values, p.limit, p.offset],
        )
      ).rows;
      return {
        items: rows.map((r) => this.dto(r)),
        total,
        limit: p.limit,
        offset: p.offset,
        simulated: this.provider.name === 'mock',
      };
    });
  }
  async cancel(weddingId: string, actorId: string, id: string, requestId: string | null = null) {
    uuidSchema.parse(id);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const row = (
        await c.query(
          "UPDATE reminders SET status='cancelled',lease_token=NULL,lease_until=NULL WHERE wedding_id=$1 AND id=$2 AND status IN ('pending','processing') RETURNING id",
          [weddingId, id],
        )
      ).rows[0];
      if (!row) throw missing();
      await c.query(
        "UPDATE notification_logs SET status='skipped',error_code='CANCELLED',lease_token=NULL,lease_until=NULL WHERE wedding_id=$1 AND reminder_id=$2 AND status IN ('pending','failed','processing')",
        [weddingId, id],
      );
      await this.audit(c, weddingId, actorId, 'reminder.cancelled', id, requestId);
    });
  }
  async deliveries(weddingId: string, actorId: string, id: string, input: unknown) {
    uuidSchema.parse(id);
    const p = notificationListSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      if (
        !(await c.query('SELECT 1 FROM reminders WHERE wedding_id=$1 AND id=$2', [weddingId, id]))
          .rowCount
      )
        throw missing();
      const where =
          ' FROM notification_logs n JOIN guests g ON g.wedding_id=n.wedding_id AND g.id=n.guest_id WHERE n.wedding_id=$1 AND n.reminder_id=$2 AND ($3::text IS NULL OR n.status=$3)',
        values = [weddingId, id, p.status ?? null];
      const total = (
        await c.query<{ total: number }>('SELECT count(*)::int AS total' + where, values)
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT n.id,n.guest_id,g.name AS guest_name,g.consent_given_at,g.consent_source,n.provider,n.template_version,n.provider_message_id,n.status,n.attempt_count,n.error_code,n.updated_at' +
            where +
            ' ORDER BY n.created_at,n.id LIMIT $4 OFFSET $5',
          [...values, p.limit, p.offset],
        )
      ).rows;
      return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
    });
  }
  private async prepare() {
    await this.db.query(
      "UPDATE reminders SET status='dead_letter',lease_token=NULL,lease_until=NULL WHERE status='processing' AND lease_until<now() AND attempt_count>=5",
    );
    const reminder = (
      await this.db.query<{
        id: string;
        wedding_id: string;
        created_by: string;
        event_id: string;
        lease_token: string;
      }>(
        "UPDATE reminders SET status='processing',attempt_count=attempt_count+1,lease_token=gen_random_uuid(),lease_until=now()+interval '2 minutes' WHERE id=(SELECT id FROM reminders WHERE attempt_count<5 AND ((status='pending' AND scheduled_at<=now()) OR (status='processing' AND lease_until<now())) ORDER BY scheduled_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *",
      )
    ).rows[0];
    if (!reminder) return false;
    try {
      await this.access.withRole(reminder.wedding_id, reminder.created_by, 'editor', async (c) => {
        const row = (
          await c.query('SELECT * FROM reminders WHERE id=$1 AND lease_token=$2 FOR UPDATE', [
            reminder.id,
            reminder.lease_token,
          ])
        ).rows[0];
        if (!row || row.status !== 'processing') return;
        const e = await this.event(c, reminder.wedding_id, reminder.event_id);
        if (e.starts_at.getTime() <= Date.now()) {
          await c.query(
            "UPDATE reminders SET status='cancelled',lease_until=NULL,lease_token=NULL WHERE id=$1",
            [reminder.id],
          );
          return;
        }
        await c.query(
          "INSERT INTO notification_logs(wedding_id,reminder_id,guest_id,provider,template_version,status,error_code) SELECT eg.wedding_id,$2,g.id,r.provider,r.template_version,CASE WHEN g.consent_given_at IS NULL OR eg.rsvp_status='declined' THEN 'skipped' ELSE 'pending' END,CASE WHEN g.consent_given_at IS NULL THEN 'NO_CONSENT' WHEN eg.rsvp_status='declined' THEN 'DECLINED' ELSE NULL END FROM event_guests eg JOIN guests g ON g.wedding_id=eg.wedding_id AND g.id=eg.guest_id JOIN reminders r ON r.id=$2 WHERE eg.wedding_id=$1 AND eg.event_id=$3 ON CONFLICT(reminder_id,guest_id) DO NOTHING",
          [reminder.wedding_id, reminder.id, reminder.event_id],
        );
        await c.query('UPDATE reminders SET lease_until=NULL,lease_token=NULL WHERE id=$1', [
          reminder.id,
        ]);
      });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 403 || error.status === 404))
        await this.db.query(
          "UPDATE reminders SET status='cancelled',lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
          [reminder.id, reminder.lease_token],
        );
      else throw error;
    }
    return true;
  }
  private async dispatch() {
    await this.db.query(
      "UPDATE notification_logs SET status='dead_letter',error_code='LEASE_EXHAUSTED',lease_until=NULL,lease_token=NULL WHERE status='processing' AND lease_until<now() AND attempt_count>=5",
    );
    const job = (
      await this.db.query<{
        id: string;
        wedding_id: string;
        reminder_id: string;
        guest_id: string;
        lease_token: string;
        attempt_count: number;
      }>(
        "UPDATE notification_logs SET status='processing',attempt_count=attempt_count+1,lease_token=gen_random_uuid(),lease_until=now()+interval '2 minutes' WHERE id=(SELECT id FROM notification_logs WHERE attempt_count<5 AND ((status IN ('pending','failed') AND next_attempt_at<=now()) OR (status='processing' AND lease_until<now())) ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *",
      )
    ).rows[0];
    if (!job) return false;
    const owner = (
      await this.db.query<{ created_by: string }>('SELECT created_by FROM reminders WHERE id=$1', [
        job.reminder_id,
      ])
    ).rows[0];
    if (!owner) return true;
    const finish = async (
      c: PoolClient,
      status: string,
      error: string | null,
      messageId: string | null = null,
    ) => {
      await c.query(
        "UPDATE notification_logs SET status=$3,error_code=$4,provider_message_id=COALESCE(provider_message_id,$5),lease_until=NULL,lease_token=NULL,next_attempt_at=now()+($6::integer*interval '1 second') WHERE id=$1 AND lease_token=$2 AND status='processing'",
        [
          job.id,
          job.lease_token,
          status,
          error,
          messageId,
          Math.min(3600, 30 * 2 ** (job.attempt_count - 1)),
        ],
      );
    };
    try {
      await this.access.withRole(job.wedding_id, owner.created_by, 'editor', async (c) => {
        const row = (
          await c.query(
            'SELECT n.status,n.provider,r.status AS reminder_status,r.event_id,r.template_name,r.template_version,r.template_language,g.name,g.phone_ciphertext,g.consent_given_at,eg.rsvp_status FROM notification_logs n JOIN reminders r ON r.id=n.reminder_id JOIN guests g ON g.wedding_id=n.wedding_id AND g.id=n.guest_id LEFT JOIN event_guests eg ON eg.wedding_id=n.wedding_id AND eg.event_id=r.event_id AND eg.guest_id=n.guest_id WHERE n.id=$1 AND n.lease_token=$2 FOR UPDATE OF n',
            [job.id, job.lease_token],
          )
        ).rows[0];
        if (!row || row.status !== 'processing') return;
        if (
          ['cancelled', 'dead_letter'].includes(row.reminder_status) ||
          !row.consent_given_at ||
          !row.rsvp_status ||
          row.rsvp_status === 'declined'
        ) {
          await finish(c, 'skipped', 'INELIGIBLE');
          return;
        }
        if (row.provider !== this.provider.name) {
          await finish(c, 'dead_letter', 'CONFIG_CHANGED');
          return;
        }
        const e = await this.event(c, job.wedding_id, row.event_id);
        if (e.starts_at.getTime() <= Date.now()) {
          await finish(c, 'skipped', 'EVENT_PASSED');
          return;
        }
        const phone = decryptPhone(
          row.phone_ciphertext,
          job.wedding_id,
          this.config.phoneEncryptionKey,
        );
        try {
          const result = await this.provider.send({
            jobId: job.id,
            phone,
            guestName: row.name,
            eventName: e.name,
            when: this.when(e),
            venue: e.venue,
            templateName: row.template_name,
            templateLanguage: row.template_language,
            templateVersion: row.template_version,
          });
          await finish(c, 'sent', null, result.messageId);
        } catch (error) {
          const retry = error instanceof ProviderError && error.retryable && job.attempt_count < 5;
          await finish(
            c,
            retry ? 'failed' : 'dead_letter',
            error instanceof ProviderError ? error.code : 'PROVIDER_FAILURE',
          );
        }
      });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 403 || error.status === 404))
        await withTransaction(this.db, (c) => finish(c, 'skipped', 'CREATOR_ACCESS_REVOKED'));
      else throw error;
    }
    return true;
  }
  async tick() {
    const prepared = await this.prepare(),
      sent = await this.dispatch();
    await this.db.query(
      "UPDATE reminders r SET status=CASE WHEN EXISTS(SELECT 1 FROM notification_logs n WHERE n.reminder_id=r.id AND n.status='dead_letter') THEN 'dead_letter' ELSE 'complete' END WHERE r.status='processing' AND r.lease_until IS NULL AND NOT EXISTS(SELECT 1 FROM notification_logs n WHERE n.reminder_id=r.id AND n.status IN ('pending','failed','processing'))",
    );
    return prepared || sent;
  }
  verifySubscription(input: unknown) {
    const d = z
      .object({
        'hub.mode': z.literal('subscribe'),
        'hub.verify_token': z.string().max(200),
        'hub.challenge': z.string().regex(/^[0-9]{1,30}$/),
      })
      .parse(input);
    const token = this.config.metaVerifyToken;
    if (
      !token ||
      !timingSafeEqual(
        Buffer.from(sha(d['hub.verify_token']), 'hex'),
        Buffer.from(sha(token), 'hex'),
      )
    )
      throw new ApiError(403, 'WEBHOOK_DENIED', 'Webhook verification failed');
    return d['hub.challenge'];
  }
  async webhook(raw: Buffer, signature: unknown) {
    const secret = this.config.metaAppSecret;
    if (
      !secret ||
      typeof signature !== 'string' ||
      !/^sha256=[a-fA-F0-9]{64}$/.test(signature) ||
      !Buffer.isBuffer(raw) ||
      raw.length > 65536
    )
      throw new ApiError(403, 'WEBHOOK_DENIED', 'Webhook verification failed');
    const expected = createHmac('sha256', secret).update(raw).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex')))
      throw new ApiError(403, 'WEBHOOK_DENIED', 'Webhook verification failed');
    let value: unknown;
    try {
      value = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'Invalid webhook JSON');
    }
    const data = webhookSchema.parse(value);
    await withTransaction(this.db, async (c) => {
      for (const entry of data.entry)
        for (const change of entry.changes) {
          if (
            change.field !== 'messages' ||
            change.value.metadata?.phone_number_id !== this.config.metaPhoneNumberId
          )
            continue;
          for (const status of change.value.statuses ?? []) {
            const log = (
              await c.query<{ id: string }>(
                "SELECT id FROM notification_logs WHERE provider='meta' AND provider_message_id=$1 FOR UPDATE",
                [status.id],
              )
            ).rows[0];
            if (!log) continue;
            const at = new Date(Number(status.timestamp) * 1000);
            if (!Number.isFinite(at.getTime())) continue;
            const eventHash = sha(status.id + ':' + status.status + ':' + status.timestamp);
            const inserted = await c.query(
              "INSERT INTO webhook_receipts(event_hash,notification_id,provider,status,event_at) VALUES($1,$2,'meta',$3,$4) ON CONFLICT(event_hash) DO NOTHING RETURNING id",
              [eventHash, log.id, status.status, at],
            );
            if (!inserted.rowCount) continue;
            await c.query(
              "UPDATE notification_logs SET status=CASE WHEN status='read' THEN 'read' WHEN $2='read' THEN 'read' WHEN status='delivered' THEN 'delivered' WHEN $2='delivered' THEN 'delivered' WHEN $2='failed' THEN 'dead_letter' ELSE status END,error_code=CASE WHEN $2='failed' AND status NOT IN ('delivered','read') THEN 'META_DELIVERY_FAILED' ELSE error_code END,status_at=GREATEST(status_at,$3::timestamptz) WHERE id=$1",
              [log.id, status.status, at],
            );
          }
        }
    });
  }
}
