import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
type Database = { query: (sql: string) => Promise<unknown> };
type Row = Record<string, unknown>;
const limits = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const baseSegments = new Set(['api', 'weddings']);
const queueNames = new Set(['reminders', 'notifications', 'reports', 'email']);
const statuses = new Set([
  'pending',
  'processing',
  'sent',
  'delivered',
  'read',
  'failed',
  'skipped',
  'cancelled',
  'complete',
  'ready',
  'dead_letter',
]);
const providers = new Set(['mock', 'meta', 'twilio']);
const labels = (values: Record<string, string>) =>
  '{' +
  Object.entries(values)
    .map(([k, v]) => k + '=' + JSON.stringify(v))
    .join(',') +
  '}';
function rows(value: unknown): Row[] {
  return typeof value === 'object' && value !== null && 'rows' in value && Array.isArray(value.rows)
    ? (value.rows as Row[])
    : [];
}
function nonnegative(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
export function metricRoute(base: string, path: unknown) {
  if (typeof path !== 'string' || path.length > 200 || !/^\/[a-zA-Z0-9_:/.-]*$/.test(path))
    return 'unmatched';
  return (
    base
      .split('/')
      .filter(Boolean)
      .map((segment) => (baseSegments.has(segment) ? segment : ':id'))
      .join('/') + path
  ).replace(/^([^/])/, '/$1');
}
export class Metrics {
  private readonly series = new Map<
    string,
    { tags: Record<string, string>; count: number; sum: number; buckets: number[] }
  >();
  middleware: RequestHandler = (req, res, next) => {
    if (['/healthz', '/readyz', '/metrics'].includes(req.path)) {
      next();
      return;
    }
    const started = performance.now();
    res.once('finish', () =>
      this.observe(
        req.method,
        metricRoute(req.baseUrl, req.route?.path),
        res.statusCode,
        (performance.now() - started) / 1000,
      ),
    );
    next();
  };
  observe(method: string, route: string, status: number, seconds: number) {
    let tags = {
        method: methods.has(method) ? method : 'OTHER',
        route,
        status: String(status >= 100 && status <= 599 ? Math.trunc(status) : 500),
      },
      key = JSON.stringify(tags);
    if (!this.series.has(key) && this.series.size >= 250) {
      tags = { method: 'OTHER', route: 'overflow', status: '0' };
      key = JSON.stringify(tags);
    }
    let row = this.series.get(key);
    if (!row) {
      row = { tags, count: 0, sum: 0, buckets: limits.map(() => 0) };
      this.series.set(key, row);
    }
    const duration = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    row.count++;
    row.sum += duration;
    limits.forEach((limit, i) => {
      if (duration <= limit) row.buckets[i] = (row.buckets[i] ?? 0) + 1;
    });
  }
  async render(database?: Database) {
    const lines = [
      '# HELP wedding_http_requests_total Completed HTTP requests.',
      '# TYPE wedding_http_requests_total counter',
      '# HELP wedding_http_request_duration_seconds HTTP response latency in seconds.',
      '# TYPE wedding_http_request_duration_seconds histogram',
    ];
    for (const row of this.series.values()) {
      lines.push('wedding_http_requests_total' + labels(row.tags) + ' ' + row.count);
      limits.forEach((limit, i) =>
        lines.push(
          'wedding_http_request_duration_seconds_bucket' +
            labels({ ...row.tags, le: String(limit) }) +
            ' ' +
            row.buckets[i],
        ),
      );
      lines.push(
        'wedding_http_request_duration_seconds_bucket' +
          labels({ ...row.tags, le: '+Inf' }) +
          ' ' +
          row.count,
        'wedding_http_request_duration_seconds_sum' + labels(row.tags) + ' ' + row.sum,
        'wedding_http_request_duration_seconds_count' + labels(row.tags) + ' ' + row.count,
      );
    }
    lines.push(
      '# HELP wedding_database_available Whether monitoring queries can reach the database.',
      '# TYPE wedding_database_available gauge',
    );
    try {
      if (!database) throw new Error('No database');
      const queues = rows(
        await database.query(
          "SELECT 'reminders' AS queue,status,count(*)::text AS depth,COALESCE(EXTRACT(EPOCH FROM now()-(min(scheduled_at) FILTER(WHERE status IN ('pending','processing') AND scheduled_at<=now()))),0)::text AS oldest FROM reminders GROUP BY status UNION ALL SELECT 'notifications',status,count(*)::text,COALESCE(EXTRACT(EPOCH FROM now()-(min(next_attempt_at) FILTER(WHERE status IN ('pending','processing','failed') AND next_attempt_at<=now()))),0)::text FROM notification_logs GROUP BY status UNION ALL SELECT 'reports',status,count(*)::text,COALESCE(EXTRACT(EPOCH FROM now()-(min(created_at) FILTER(WHERE status IN ('pending','processing')))),0)::text FROM report_jobs GROUP BY status UNION ALL SELECT 'email',status,count(*)::text,COALESCE(EXTRACT(EPOCH FROM now()-(min(next_attempt_at) FILTER(WHERE status IN ('pending','processing','failed') AND next_attempt_at<=now()))),0)::text FROM email_outbox GROUP BY status",
        ),
      );
      const notifications = rows(
        await database.query(
          "SELECT provider,status,count(*)::text AS total FROM notification_logs WHERE created_at>=now()-interval '1 hour' GROUP BY provider,status",
        ),
      );
      lines.push(
        'wedding_database_available 1',
        '# HELP wedding_job_queue_depth Jobs by queue and status.',
        '# TYPE wedding_job_queue_depth gauge',
        '# HELP wedding_job_oldest_seconds Age of the oldest outstanding job by queue and status.',
        '# TYPE wedding_job_oldest_seconds gauge',
        '# HELP wedding_notifications_last_hour Notification states for jobs created in the last hour.',
        '# TYPE wedding_notifications_last_hour gauge',
      );
      const lookup = new Map(
        queues
          .filter((r) => queueNames.has(String(r.queue)) && statuses.has(String(r.status)))
          .map((r) => [String(r.queue) + ':' + String(r.status), r]),
      );
      for (const queue of queueNames)
        for (const status of statuses) {
          const row = lookup.get(queue + ':' + status),
            tag = labels({ queue, status });
          lines.push(
            'wedding_job_queue_depth' + tag + ' ' + nonnegative(row?.depth),
            'wedding_job_oldest_seconds' + tag + ' ' + nonnegative(row?.oldest),
          );
        }
      const counts = new Map(
        notifications
          .filter((r) => providers.has(String(r.provider)) && statuses.has(String(r.status)))
          .map((r) => [String(r.provider) + ':' + String(r.status), r]),
      );
      for (const provider of providers)
        for (const status of statuses)
          lines.push(
            'wedding_notifications_last_hour' +
              labels({ provider, status }) +
              ' ' +
              nonnegative(counts.get(provider + ':' + status)?.total),
          );
    } catch {
      lines.push('wedding_database_available 0');
    }
    return lines.join('\n') + '\n';
  }
  endpoint(token: string | undefined, database?: Database): RequestHandler {
    return async (req, res) => {
      if (!token) {
        res
          .status(404)
          .json({ error: { code: 'NOT_FOUND', message: 'The requested resource was not found' } });
        return;
      }
      const value = req.get('authorization') ?? '',
        expected = 'Bearer ' + token;
      if (
        !/^Bearer [a-fA-F0-9]{64}$/.test(value) ||
        value.length !== expected.length ||
        !timingSafeEqual(Buffer.from(value), Buffer.from(expected))
      ) {
        res
          .status(401)
          .set('WWW-Authenticate', 'Bearer')
          .json({ error: { code: 'UNAUTHORIZED', message: 'Monitoring authorization required' } });
        return;
      }
      res
        .set('Cache-Control', 'private, no-store')
        .type('text/plain; version=0.0.4; charset=utf-8')
        .send(await this.render(database));
    };
  }
}
