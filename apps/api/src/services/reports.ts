import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  categorySchema,
  uuidSchema,
  reportCreateSchema,
  reportListSchema,
  reportDownloadSchema,
} from '@wedding-planner/shared';
import { AuthorizationService } from './authorization.js';
import type { AppConfig } from '../config.js';
import { ApiError } from '../errors.js';
import { decryptPhone } from '../phone.js';
import { safeMinor } from './expenses.js';
import { renderReport } from './report-renderer.js';
import type { ReportData } from './report-renderer.js';

type Job = {
  id: string;
  wedding_id: string;
  requested_by: string;
  event_id: string | null;
  kind: 'budget' | 'guests' | 'event';
  format: 'pdf' | 'csv';
  status: string;
  attempt_count: number;
  lease_token: string;
  expires_at: Date | null;
  output: Buffer | null;
  filename: string | null;
  content_type: string | null;
  error_code: string | null;
  created_at: Date;
  updated_at: Date;
};
const missing = () => new ApiError(404, 'NOT_FOUND', 'The requested report was not found');
const metadata =
  'id,wedding_id,requested_by,event_id,kind,format,status,attempt_count,expires_at,filename,content_type,error_code,created_at,updated_at';
export class ReportService {
  private readonly signingKey: Buffer;
  private readonly storageKey: Buffer;
  constructor(
    private readonly db: Pool,
    private readonly access: AuthorizationService,
    config: AppConfig,
    private readonly renderer = renderReport,
  ) {
    const master = Buffer.from(config.reportSigningSecret, 'hex');
    this.signingKey = Buffer.from(
      hkdfSync('sha256', master, Buffer.alloc(0), 'report-download-v1', 32),
    );
    this.storageKey = Buffer.from(
      hkdfSync('sha256', master, Buffer.alloc(0), 'report-storage-v1', 32),
    );
    this.phoneKey = config.phoneEncryptionKey;
  }
  private readonly phoneKey: string;
  private dto(row: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries(row).map(([k, v]) => [
        k.replace(/_([a-z])/g, (_m, l: string) => l.toUpperCase()),
        v,
      ]),
    );
  }
  private sign(job: Job, expires: string) {
    return createHmac('sha256', this.signingKey)
      .update([job.wedding_id, job.id, job.requested_by, expires].join(':'))
      .digest();
  }
  private encrypt(job: Job, data: Buffer) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.storageKey, iv);
    cipher.setAAD(Buffer.from(job.wedding_id + ':' + job.id));
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), encrypted]);
  }
  private decrypt(job: Job) {
    const value = job.output!;
    if (value.length < 29 || value[0] !== 1) throw new Error('Invalid report output');
    const decipher = createDecipheriv('aes-256-gcm', this.storageKey, value.subarray(1, 13));
    decipher.setAuthTag(value.subarray(13, 29));
    decipher.setAAD(Buffer.from(job.wedding_id + ':' + job.id));
    return Buffer.concat([decipher.update(value.subarray(29)), decipher.final()]);
  }
  private async event(c: PoolClient, weddingId: string, eventId: string | null) {
    if (
      eventId &&
      !(await c.query('SELECT 1 FROM events WHERE wedding_id=$1 AND id=$2', [weddingId, eventId]))
        .rowCount
    )
      throw new ApiError(400, 'INVALID_VALUE', 'Choose an event in this wedding');
  }
  async create(
    weddingId: string,
    actorId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const d = reportCreateSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))', [
        'reports:' + actorId,
      ]);
      await this.event(c, weddingId, d.eventId);
      const active = (
        await c.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM report_jobs WHERE requested_by=$1 AND status IN ('pending','processing')",
          [actorId],
        )
      ).rows[0]!.n;
      if (active >= 5)
        throw new ApiError(429, 'REPORT_LIMIT', 'Wait for your queued reports to finish');
      const row = (
        await c.query<Job>(
          'INSERT INTO report_jobs(wedding_id,requested_by,event_id,kind,format) VALUES($1,$2,$3,$4,$5) RETURNING ' +
            metadata,
          [weddingId, actorId, d.eventId, d.kind, d.format],
        )
      ).rows[0]!;
      await c.query(
        "INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id,request_id) VALUES($1,$2,'report.requested','report',$3,$4)",
        [weddingId, actorId, row.id, requestId],
      );
      return this.dto(row);
    });
  }
  async list(weddingId: string, actorId: string, input: unknown) {
    const p = reportListSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const where =
          ' FROM report_jobs WHERE wedding_id=$1 AND requested_by=$2 AND ($3::text IS NULL OR status=$3)',
        values = [weddingId, actorId, p.status ?? null];
      const total = (
        await c.query<{ total: number }>('SELECT count(*)::int AS total' + where, values)
      ).rows[0]!.total;
      const rows = (
        await c.query<Job>(
          'SELECT ' + metadata + where + ' ORDER BY created_at DESC,id LIMIT $4 OFFSET $5',
          [...values, p.limit, p.offset],
        )
      ).rows;
      return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
    });
  }
  async status(weddingId: string, actorId: string, id: string) {
    uuidSchema.parse(id);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const job = (
        await c.query<Job>(
          'SELECT ' +
            metadata +
            ' FROM report_jobs WHERE wedding_id=$1 AND id=$2 AND requested_by=$3',
          [weddingId, id, actorId],
        )
      ).rows[0];
      if (!job) throw missing();
      let downloadUrl: string | undefined;
      if (job.status === 'ready' && job.expires_at && job.expires_at.getTime() > Date.now()) {
        const expires = String(
          Math.min(
            Math.floor(Date.now() / 1000) + 300,
            Math.floor(job.expires_at.getTime() / 1000),
          ),
        );
        downloadUrl =
          '/api/weddings/' +
          weddingId +
          '/reports/' +
          id +
          '/download?' +
          new URLSearchParams({ expires, signature: this.sign(job, expires).toString('hex') });
      }
      return { ...this.dto(job), downloadUrl };
    });
  }
  async download(weddingId: string, actorId: string, id: string, input: unknown) {
    uuidSchema.parse(id);
    const d = reportDownloadSchema.parse(input),
      now = Math.floor(Date.now() / 1000);
    if (Number(d.expires) < now || Number(d.expires) > now + 300)
      throw new ApiError(403, 'LINK_EXPIRED', 'Generate a fresh download link');
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const job = (
        await c.query<Job>(
          'SELECT * FROM report_jobs WHERE wedding_id=$1 AND id=$2 AND requested_by=$3',
          [weddingId, id, actorId],
        )
      ).rows[0];
      if (
        !job ||
        job.status !== 'ready' ||
        !job.output ||
        !job.expires_at ||
        job.expires_at.getTime() <= Date.now()
      )
        throw missing();
      if (!timingSafeEqual(this.sign(job, d.expires), Buffer.from(d.signature, 'hex')))
        throw new ApiError(403, 'LINK_INVALID', 'Generate a fresh download link');
      const data = this.decrypt(job);
      await c.query(
        "INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id) VALUES($1,$2,'report.downloaded','report',$3)",
        [weddingId, actorId, id],
      );
      return { data, filename: job.filename!, contentType: job.content_type! };
    });
  }
  private async snapshot(c: PoolClient, job: Job): Promise<ReportData> {
    await this.event(c, job.wedding_id, job.event_id);
    const wedding = (
      await c.query<{
        name: string;
        currency: string;
        timezone: string;
        total_budget_minor: number;
      }>('SELECT name,currency,timezone,total_budget_minor FROM weddings WHERE id=$1', [
        job.wedding_id,
      ])
    ).rows[0]!;
    const subtitle =
      'Generated ' + new Date().toISOString() + ' | ' + wedding.currency + ' | ' + wedding.timezone;
    if (job.kind === 'budget') {
      const budgets = (
        await c.query('SELECT category,amount_minor FROM budgets WHERE wedding_id=$1', [
          job.wedding_id,
        ])
      ).rows;
      const values = (
        await c.query(
          'SELECT e.category,sum(e.amount_minor)::text AS committed,COALESCE(sum(p.paid),0)::text AS paid FROM expenses e LEFT JOIN LATERAL(SELECT sum(amount_minor) AS paid FROM expense_payments WHERE wedding_id=e.wedding_id AND expense_id=e.id)p ON true WHERE e.wedding_id=$1 AND ($2::uuid IS NULL OR e.event_id=$2) GROUP BY e.category',
          [job.wedding_id, job.event_id],
        )
      ).rows;
      const rows = categorySchema.options.map((category) => {
        const expense = values.find((r) => r.category === category),
          budget = budgets.find((r) => r.category === category),
          committed = safeMinor(expense?.committed ?? 0),
          paid = safeMinor(expense?.paid ?? 0);
        return [category, budget?.amount_minor ?? 0, committed, paid, committed - paid];
      });
      return {
        title: wedding.name + ' — Budget report',
        subtitle:
          subtitle + ' | All amounts in minor units. Wedding budget: ' + wedding.total_budget_minor,
        headers: [
          'Category',
          'Category budget (minor)',
          'Committed (minor)',
          'Paid (minor)',
          'Outstanding (minor)',
        ],
        rows,
      };
    }
    if (job.kind === 'guests') {
      const rows = (
        await c.query(
          'SELECT g.name,g.phone_ciphertext,g.party_size,COALESCE(eg.rsvp_status,g.rsvp_status) AS rsvp,g.consent_given_at FROM guests g LEFT JOIN event_guests eg ON eg.wedding_id=g.wedding_id AND eg.guest_id=g.id AND eg.event_id=$2 WHERE g.wedding_id=$1 AND ($2::uuid IS NULL OR eg.id IS NOT NULL) ORDER BY g.name,g.id LIMIT 2001',
          [job.wedding_id, job.event_id],
        )
      ).rows;
      return {
        title: wedding.name + ' — Guest and RSVP report',
        subtitle,
        headers: ['Guest', 'Phone', 'Party size', 'RSVP', 'Reminder consent'],
        rows: rows.map((r) => [
          r.name,
          decryptPhone(r.phone_ciphertext, job.wedding_id, this.phoneKey),
          r.party_size,
          r.rsvp,
          r.consent_given_at ? 'Granted' : 'Not granted',
        ]),
      };
    }
    const rows = (
      await c.query(
        "SELECT e.id,e.name,e.starts_at,e.timezone,e.venue,e.address,(SELECT count(*)::int FROM event_guests eg WHERE eg.wedding_id=e.wedding_id AND eg.event_id=e.id) AS guests,(SELECT count(*)::int FROM event_guests eg WHERE eg.wedding_id=e.wedding_id AND eg.event_id=e.id AND eg.rsvp_status='accepted') AS accepted,(SELECT COALESCE(sum(amount_minor),0)::text FROM expenses x WHERE x.wedding_id=e.wedding_id AND x.event_id=e.id) AS committed FROM events e WHERE e.wedding_id=$1 AND ($2::uuid IS NULL OR e.id=$2) ORDER BY e.starts_at,e.id LIMIT 2001",
        [job.wedding_id, job.event_id],
      )
    ).rows;
    return {
      title: wedding.name + ' — Event summary',
      subtitle,
      headers: [
        'Event',
        'Local time',
        'Timezone',
        'Venue',
        'Address',
        'Invited guests',
        'Accepted guests',
        'Committed (minor)',
      ],
      rows: rows.map((r) => [
        r.name,
        new Intl.DateTimeFormat('en-GB', {
          timeZone: r.timezone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(r.starts_at),
        r.timezone,
        r.venue,
        r.address,
        r.guests,
        r.accepted,
        safeMinor(r.committed),
      ]),
    };
  }
  async tick() {
    await this.db.query(
      "UPDATE report_jobs SET output=NULL,status='failed',error_code='EXPIRED',filename=NULL,content_type=NULL WHERE output IS NOT NULL AND expires_at<=now()",
    );
    await this.db.query(
      "UPDATE report_jobs SET status='failed',error_code='LEASE_EXHAUSTED',lease_token=NULL,lease_until=NULL WHERE status='processing' AND lease_until<now() AND attempt_count>=5",
    );
    const job = (
      await this.db.query<Job>(
        "UPDATE report_jobs SET status='processing',attempt_count=attempt_count+1,lease_token=gen_random_uuid(),lease_until=now()+interval '2 minutes' WHERE id=(SELECT id FROM report_jobs WHERE attempt_count<5 AND (status='pending' OR (status='processing' AND lease_until<now())) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *",
      )
    ).rows[0];
    if (!job) return false;
    try {
      await this.access.withRole(job.wedding_id, job.requested_by, 'viewer', async (c) => {
        const current = (
          await c.query('SELECT 1 FROM report_jobs WHERE id=$1 AND lease_token=$2 FOR UPDATE', [
            job.id,
            job.lease_token,
          ])
        ).rowCount;
        if (!current) return;
        const snapshot = await this.snapshot(c, job),
          data = await this.renderer(snapshot, job.format);
        const output = this.encrypt(job, data);
        if (output.length > 10485760)
          throw new ApiError(409, 'REPORT_LIMIT', 'Report output exceeds 10 MiB');
        await c.query(
          "UPDATE report_jobs SET output=$3,status='ready',filename=$4,content_type=$5,expires_at=now()+interval '24 hours',lease_token=NULL,lease_until=NULL,error_code=NULL WHERE id=$1 AND lease_token=$2",
          [
            job.id,
            job.lease_token,
            output,
            'wedding-' + job.kind + '-' + job.id + '.' + job.format,
            job.format === 'pdf' ? 'application/pdf' : 'text/csv',
          ],
        );
        await c.query(
          "INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id) VALUES($1,$2,'report.generated','report',$3)",
          [job.wedding_id, job.requested_by, job.id],
        );
      });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'GENERATION_FAILED';
      const retry = !(error instanceof ApiError) && job.attempt_count < 5;
      await this.db.query(
        "UPDATE report_jobs SET status=$3,error_code=$4,lease_token=NULL,lease_until=CASE WHEN $3='processing' THEN now()+interval '1 minute' ELSE NULL END WHERE id=$1 AND lease_token=$2",
        [job.id, job.lease_token, retry ? 'processing' : 'failed', code],
      );
    }
    return true;
  }
}
