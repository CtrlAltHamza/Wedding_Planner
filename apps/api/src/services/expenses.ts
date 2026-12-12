import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  uuidSchema,
  financePageSchema,
  categorySchema,
  expenseCreateSchema,
  expensePatchSchema,
  expenseListSchema,
  paymentSchema,
  budgetSchema,
  budgetBatchSchema,
  receiptMetadataSchema,
} from '@wedding-planner/shared';
import { ApiError } from '../errors.js';
import { parseCsv, writeCsv } from '../csv.js';
import { AuthorizationService } from './authorization.js';

type Row = Record<string, unknown>;
const notFound = () =>
  new ApiError(404, 'NOT_FOUND', 'The requested expense or attachment was not found');
const invalid = (message: string) => new ApiError(400, 'INVALID_VALUE', message);
const csvHeaders = [
  'eventId',
  'description',
  'amountMinor',
  'currency',
  'category',
  'vendorId',
  'incurredOn',
];
export function safeMinor(value: unknown) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0)
    throw new ApiError(409, 'AMOUNT_RANGE', 'The aggregate amount exceeds the supported range');
  return n;
}
export class ExpenseService {
  constructor(private readonly access: AuthorizationService) {}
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
  private dto(row: Row) {
    const result: Row = {};
    for (const [key, value] of Object.entries(row))
      result[key.replace(/_([a-z])/g, (_m, l: string) => l.toUpperCase())] = value;
    if (Object.hasOwn(row, 'paid_minor')) {
      result.paidMinor = safeMinor(row.paid_minor);
      result.outstandingMinor = Number(row.amount_minor) - Number(result.paidMinor);
      result.status =
        Number(result.paidMinor) === 0
          ? 'unpaid'
          : Number(result.outstandingMinor) === 0
            ? 'paid'
            : 'partial';
    }
    return result;
  }
  private async row(c: PoolClient, weddingId: string, id: string) {
    const row = (
      await c.query(
        'SELECT e.*,(SELECT COALESCE(sum(amount_minor),0)::text FROM expense_payments p WHERE p.expense_id=e.id AND p.wedding_id=e.wedding_id) AS paid_minor FROM expenses e WHERE wedding_id=$1 AND id=$2',
        [weddingId, id],
      )
    ).rows[0];
    if (!row) throw notFound();
    return row;
  }
  async list(weddingId: string, actorId: string, input: unknown) {
    const p = expenseListSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const columns = {
        createdAt: 'e.created_at',
        description: 'e.description',
        amountMinor: 'e.amount_minor',
        incurredOn: 'e.incurred_on',
      };
      const from =
        " FROM expenses e LEFT JOIN LATERAL(SELECT COALESCE(sum(amount_minor),0) AS paid FROM expense_payments WHERE expense_id=e.id AND wedding_id=e.wedding_id)p ON true WHERE e.wedding_id=$1 AND position(lower($2) in lower(e.description))>0 AND ($3::text IS NULL OR e.category=$3) AND ($4::uuid IS NULL OR e.event_id=$4) AND ($5::text IS NULL OR CASE WHEN p.paid=0 THEN 'unpaid' WHEN p.paid=e.amount_minor THEN 'paid' ELSE 'partial' END=$5)";
      const values = [weddingId, p.search, p.category ?? null, p.eventId ?? null, p.status ?? null];
      const total = (
        await c.query<{ total: number }>('SELECT count(*)::int AS total' + from, values)
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT e.*,p.paid::text AS paid_minor' +
            from +
            ' ORDER BY ' +
            columns[p.sort] +
            (p.direction === 'asc' ? ' ASC' : ' DESC') +
            ',e.id LIMIT $6 OFFSET $7',
          [...values, p.limit, p.offset],
        )
      ).rows;
      return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
    });
  }
  async get(weddingId: string, actorId: string, id: string) {
    uuidSchema.parse(id);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) =>
      this.dto(await this.row(c, weddingId, id)),
    );
  }
  private async insert(
    c: PoolClient,
    weddingId: string,
    actorId: string,
    d: z.infer<typeof expenseCreateSchema>,
    requestId: string | null,
  ) {
    const wedding = (
      await c.query<{ currency: string }>('SELECT currency FROM weddings WHERE id=$1', [weddingId])
    ).rows[0]!;
    if (d.currency && d.currency !== wedding.currency) throw invalid('Use the wedding currency');
    const row = (
      await c.query(
        'INSERT INTO expenses(wedding_id,event_id,vendor_id,description,amount_minor,currency,category,incurred_on) SELECT w.id,$2,$3,$4,$5,w.currency,$6,COALESCE($7::date,(now() AT TIME ZONE w.timezone)::date) FROM weddings w WHERE w.id=$1 RETURNING id',
        [
          weddingId,
          d.eventId,
          d.vendorId,
          d.description,
          d.amountMinor,
          d.category,
          d.incurredOn ?? null,
        ],
      )
    ).rows[0]!;
    await this.audit(c, weddingId, actorId, 'expense.created', 'expense', row.id, requestId);
    return this.dto(await this.row(c, weddingId, row.id));
  }
  async create(
    weddingId: string,
    actorId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const data = expenseCreateSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', (c) =>
      this.insert(c, weddingId, actorId, data, requestId),
    );
  }
  async update(
    weddingId: string,
    actorId: string,
    id: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    const { expectedRevision, ...d } = expensePatchSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const current = await this.row(c, weddingId, id);
      if (expectedRevision !== undefined && current.revision !== expectedRevision)
        throw new ApiError(
          409,
          'EDIT_CONFLICT',
          'This expense changed since you loaded it. Refresh and try again.',
        );
      const fields = {
        eventId: 'event_id',
        vendorId: 'vendor_id',
        description: 'description',
        amountMinor: 'amount_minor',
        currency: 'currency',
        category: 'category',
        incurredOn: 'incurred_on',
      };
      const entries = Object.entries(d).map(
        ([k, v]) => [fields[k as keyof typeof fields], v] as const,
      );
      await c.query(
        'UPDATE expenses SET ' +
          entries.map(([key], i) => key + '=$' + (i + 3)).join(',') +
          ' WHERE wedding_id=$1 AND id=$2',
        [weddingId, id, ...entries.map(([, v]) => v)],
      );
      await this.audit(c, weddingId, actorId, 'expense.updated', 'expense', id, requestId);
      return this.dto(await this.row(c, weddingId, id));
    });
  }
  async remove(weddingId: string, actorId: string, id: string, requestId: string | null = null) {
    uuidSchema.parse(id);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      if (
        !(
          await c.query('DELETE FROM expenses WHERE wedding_id=$1 AND id=$2 RETURNING id', [
            weddingId,
            id,
          ])
        ).rowCount
      )
        throw notFound();
      await this.audit(c, weddingId, actorId, 'expense.deleted', 'expense', id, requestId);
    });
  }
  async payments(weddingId: string, actorId: string, id: string, input: unknown = {}) {
    uuidSchema.parse(id);
    const p = financePageSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      await this.row(c, weddingId, id);
      const total = (
        await c.query<{ total: number }>(
          'SELECT count(*)::int AS total FROM expense_payments WHERE wedding_id=$1 AND expense_id=$2',
          [weddingId, id],
        )
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT * FROM expense_payments WHERE wedding_id=$1 AND expense_id=$2 ORDER BY paid_at,id LIMIT $3 OFFSET $4',
          [weddingId, id, p.limit, p.offset],
        )
      ).rows;
      return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
    });
  }
  async pay(
    weddingId: string,
    actorId: string,
    id: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    const d = paymentSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      await this.row(c, weddingId, id);
      const row = (
        await c.query(
          'INSERT INTO expense_payments(wedding_id,expense_id,amount_minor,paid_at,reference) VALUES($1,$2,$3,COALESCE($4::timestamptz,now()),$5) RETURNING *',
          [weddingId, id, d.amountMinor, d.paidAt ?? null, d.reference],
        )
      ).rows[0]!;
      await this.audit(c, weddingId, actorId, 'payment.created', 'payment', row.id, requestId);
      return this.dto(row);
    });
  }
  async removePayment(
    weddingId: string,
    actorId: string,
    id: string,
    paymentId: string,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    uuidSchema.parse(paymentId);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const row = (
        await c.query(
          'DELETE FROM expense_payments WHERE wedding_id=$1 AND expense_id=$2 AND id=$3 RETURNING id',
          [weddingId, id, paymentId],
        )
      ).rows[0];
      if (!row) throw notFound();
      await this.audit(c, weddingId, actorId, 'payment.deleted', 'payment', paymentId, requestId);
    });
  }
  async budgets(weddingId: string, actorId: string) {
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => ({
      items: (
        await c.query('SELECT * FROM budgets WHERE wedding_id=$1 ORDER BY category', [weddingId])
      ).rows.map((r) => this.dto(r)),
    }));
  }
  async setBudget(
    weddingId: string,
    actorId: string,
    category: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    categorySchema.parse(category);
    const d = budgetSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const row = (
        await c.query(
          'INSERT INTO budgets(wedding_id,category,amount_minor) VALUES($1,$2,$3) ON CONFLICT(wedding_id,category) DO UPDATE SET amount_minor=EXCLUDED.amount_minor RETURNING *',
          [weddingId, category, d.amountMinor],
        )
      ).rows[0]!;
      await this.audit(c, weddingId, actorId, 'budget.updated', 'budget', row.id, requestId);
      return this.dto(row);
    });
  }
  async setBudgets(
    weddingId: string,
    actorId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const d = budgetBatchSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      const items = [];
      for (const entry of d.items) {
        const row = (
          await c.query(
            'INSERT INTO budgets(wedding_id,category,amount_minor) VALUES($1,$2,$3) ON CONFLICT(wedding_id,category) DO UPDATE SET amount_minor=EXCLUDED.amount_minor RETURNING *',
            [weddingId, entry.category, entry.amountMinor],
          )
        ).rows[0]!;
        await this.audit(c, weddingId, actorId, 'budget.updated', 'budget', row.id, requestId);
        items.push(this.dto(row));
      }
      return { items };
    });
  }
  async aggregate(weddingId: string, actorId: string) {
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const w = (
        await c.query<{ currency: string; timezone: string; total_budget_minor: number }>(
          'SELECT currency,timezone,total_budget_minor FROM weddings WHERE id=$1',
          [weddingId],
        )
      ).rows[0]!;
      const budget = (
        await c.query('SELECT category,amount_minor FROM budgets WHERE wedding_id=$1', [weddingId])
      ).rows;
      const expenses = (
        await c.query(
          'SELECT e.category,sum(e.amount_minor)::text AS committed,COALESCE(sum(p.paid),0)::text AS paid FROM expenses e LEFT JOIN LATERAL(SELECT sum(amount_minor) AS paid FROM expense_payments WHERE expense_id=e.id AND wedding_id=e.wedding_id)p ON true WHERE e.wedding_id=$1 GROUP BY e.category',
          [weddingId],
        )
      ).rows;
      const byCategory = categorySchema.options.map((category) => {
        const e = expenses.find((r) => r.category === category),
          b = budget.find((r) => r.category === category);
        return {
          category,
          budgetMinor: b?.amount_minor ?? 0,
          committedMinor: safeMinor(e?.committed ?? 0),
          paidMinor: safeMinor(e?.paid ?? 0),
        };
      });
      const timeline = (
        await c.query(
          'WITH entries AS(SELECT incurred_on AS day,amount_minor::bigint AS committed,0::bigint AS paid FROM expenses WHERE wedding_id=$1 UNION ALL SELECT (paid_at AT TIME ZONE $2)::date,0,amount_minor FROM expense_payments WHERE wedding_id=$1) SELECT day::text,sum(committed)::text AS committed,sum(paid)::text AS paid FROM entries GROUP BY day ORDER BY day',
          [weddingId, w.timezone],
        )
      ).rows.map((r) => ({
        date: r.day,
        committedMinor: safeMinor(r.committed),
        paidMinor: safeMinor(r.paid),
      }));
      const committedMinor = safeMinor(byCategory.reduce((n, r) => n + r.committedMinor, 0)),
        paidMinor = safeMinor(byCategory.reduce((n, r) => n + r.paidMinor, 0));
      return {
        currency: w.currency,
        budgetMinor: w.total_budget_minor,
        categoryBudgetMinor: safeMinor(byCategory.reduce((n, r) => n + r.budgetMinor, 0)),
        committedMinor,
        paidMinor,
        outstandingMinor: committedMinor - paidMinor,
        byCategory,
        overTime: timeline,
      };
    });
  }
  async importCsv(
    weddingId: string,
    actorId: string,
    input: Buffer,
    requestId: string | null = null,
  ) {
    if (!Buffer.isBuffer(input)) throw invalid('Send UTF-8 text/csv');
    const [headers, ...rows] = parseCsv(input);
    if (headers!.join(',') !== csvHeaders.join(','))
      throw new ApiError(
        400,
        'CSV_HEADERS',
        'Use eventId,description,amountMinor,currency,category,vendorId,incurredOn in that order',
      );
    const data = rows.map((r, index) => {
      if (r.length !== 7 || !/^\d+$/.test(r[2]!))
        throw new ApiError(400, 'CSV_ROW', 'Check CSV row ' + (index + 2));
      const value = expenseCreateSchema.safeParse({
        eventId: r[0],
        description: r[1],
        amountMinor: Number(r[2]),
        currency: r[3],
        category: r[4],
        vendorId: r[5] || null,
        incurredOn: r[6] || undefined,
      });
      if (!value.success) throw new ApiError(400, 'CSV_ROW', 'Check CSV row ' + (index + 2));
      return value.data;
    });
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      for (const d of data) await this.insert(c, weddingId, actorId, d, requestId);
      return { imported: data.length };
    });
  }
  async exportCsv(weddingId: string, actorId: string) {
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const rows = (
        await c.query(
          'SELECT event_id,description,amount_minor,currency,category,vendor_id,incurred_on::text FROM expenses WHERE wedding_id=$1 ORDER BY incurred_on,id LIMIT 10001',
          [weddingId],
        )
      ).rows;
      if (rows.length > 10000)
        throw new ApiError(409, 'EXPORT_LIMIT', 'Use a queued report for larger exports');
      return writeCsv(
        csvHeaders,
        rows.map((r) => [
          r.event_id,
          r.description,
          r.amount_minor,
          r.currency,
          r.category,
          r.vendor_id,
          r.incurred_on,
        ]),
      );
    });
  }
  async receipts(weddingId: string, actorId: string, id: string, input: unknown = {}) {
    uuidSchema.parse(id);
    const p = financePageSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      await this.row(c, weddingId, id);
      const total = (
        await c.query<{ total: number }>(
          'SELECT count(*)::int AS total FROM expense_receipts WHERE wedding_id=$1 AND expense_id=$2',
          [weddingId, id],
        )
      ).rows[0]!.total;
      const rows = (
        await c.query(
          'SELECT id,filename,media_type,sha256,octet_length(data) AS size,created_at FROM expense_receipts WHERE wedding_id=$1 AND expense_id=$2 ORDER BY created_at,id LIMIT $3 OFFSET $4',
          [weddingId, id, p.limit, p.offset],
        )
      ).rows;
      return { items: rows.map((r) => this.dto(r)), total, limit: p.limit, offset: p.offset };
    });
  }
  async uploadReceipt(
    weddingId: string,
    actorId: string,
    id: string,
    metadata: unknown,
    data: Buffer,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    const m = receiptMetadataSchema.parse(metadata);
    if (!Buffer.isBuffer(data) || !data.length || data.length > 5242880)
      throw invalid('Receipt must contain 1 byte to 5 MiB');
    const signatures: Record<string, Buffer> = {
      'image/png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      'image/jpeg': Buffer.from([255, 216, 255]),
      'application/pdf': Buffer.from('%PDF-'),
    };
    const signature = signatures[m.mediaType]!;
    if (!data.subarray(0, signature.length).equals(signature))
      throw invalid('Receipt content must match its media type');
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      await this.row(c, weddingId, id);
      const row = (
        await c.query(
          'INSERT INTO expense_receipts(wedding_id,expense_id,uploaded_by,filename,media_type,data,sha256) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,filename,media_type,sha256,created_at',
          [
            weddingId,
            id,
            actorId,
            m.filename,
            m.mediaType,
            data,
            createHash('sha256').update(data).digest('hex'),
          ],
        )
      ).rows[0]!;
      await this.audit(c, weddingId, actorId, 'receipt.uploaded', 'receipt', row.id, requestId);
      return this.dto(row);
    });
  }
  async downloadReceipt(weddingId: string, actorId: string, id: string, receiptId: string) {
    uuidSchema.parse(id);
    uuidSchema.parse(receiptId);
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const row = (
        await c.query<{ data: Buffer; filename: string }>(
          'SELECT data,filename FROM expense_receipts WHERE wedding_id=$1 AND expense_id=$2 AND id=$3',
          [weddingId, id, receiptId],
        )
      ).rows[0];
      if (!row) throw notFound();
      return row;
    });
  }
  async removeReceipt(
    weddingId: string,
    actorId: string,
    id: string,
    receiptId: string,
    requestId: string | null = null,
  ) {
    uuidSchema.parse(id);
    uuidSchema.parse(receiptId);
    return this.access.withRole(weddingId, actorId, 'editor', async (c) => {
      if (
        !(
          await c.query(
            'DELETE FROM expense_receipts WHERE wedding_id=$1 AND expense_id=$2 AND id=$3 RETURNING id',
            [weddingId, id, receiptId],
          )
        ).rowCount
      )
        throw notFound();
      await this.audit(c, weddingId, actorId, 'receipt.deleted', 'receipt', receiptId, requestId);
    });
  }
}
