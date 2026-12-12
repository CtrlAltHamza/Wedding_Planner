import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { Metrics, metricRoute } from './metrics.js';
import { createApp } from './app.js';
import { createDatabase } from './db.js';
import { testConfig } from '../test/config.js';
const token = 'ab'.repeat(32);
describe('private monitoring', () => {
  it('disables metrics without a token and rejects invalid credentials without querying private data', async () => {
    expect((await request(createApp({ config: testConfig() })).get('/metrics')).status).toBe(404);
    const app = createApp({ config: testConfig({ METRICS_TOKEN: token }) });
    for (const value of [
      '',
      'Bearer wrong',
      'Bearer ' + 'é'.repeat(64),
      'Bearer ' + 'cd'.repeat(32),
    ])
      expect((await request(app).get('/metrics').set('Authorization', value)).status).toBe(401);
    const response = await request(app).get('/metrics').auth(token, { type: 'bearer' });
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.text).toContain('wedding_database_available 0');
    expect(response.text).not.toContain(token);
  });
  it('exports cumulative histograms with bounded route labels, no personal values and a fixed series limit', async () => {
    const metrics = new Metrics();
    metrics.observe('GET', '/api/weddings/:weddingId', 200, 0.02);
    metrics.observe('GET', '/api/weddings/:weddingId', 200, 0.3);
    let text = await metrics.render();
    expect(text).toContain('le="0.025"} 1');
    expect(text).toContain('le="+Inf"} 2');
    expect(text).toContain(
      'wedding_http_request_duration_seconds_sum{method="GET",route="/api/weddings/:weddingId",status="200"} 0.32',
    );
    expect(metricRoute('/api/weddings/secret@example.test', '/expenses/:id')).toBe(
      '/api/weddings/:id/expenses/:id',
    );
    expect(metricRoute('/api', undefined)).toBe('unmatched');
    for (let i = 0; i < 400; i++) metrics.observe('GET', '/synthetic-' + i, 200, 0.1);
    text = await metrics.render();
    expect(
      text.split('\n').filter((line) => line.startsWith('wedding_http_requests_total{')).length,
    ).toBeLessThanOrEqual(251);
    const app = createApp({ config: testConfig({ METRICS_TOKEN: token }) });
    await request(app).get('/api/private@example.test?signature=synthetic-private-proof');
    const response = await request(app).get('/metrics').auth(token, { type: 'bearer' });
    expect(response.text).toContain('route="unmatched"');
    expect(response.text).not.toMatch(/private@example|synthetic-private-proof|authorization/i);
  });
  it('exposes only fixed queue/provider/status values and reports database failure safely', async () => {
    const metrics = new Metrics(),
      db = {
        query: async (sql: string) => ({
          rows: sql.includes("SELECT 'reminders'")
            ? [
                { queue: 'reminders', status: 'pending', depth: '2', oldest: '12' },
                { queue: 'private-phone', status: 'pending', depth: 100 },
              ]
            : [{ provider: 'mock', status: 'sent', total: '3' }],
        }),
      };
    const text = await metrics.render(db);
    expect(text).toContain('wedding_database_available 1');
    expect(text).toContain('wedding_job_queue_depth{queue="reminders",status="pending"} 2');
    expect(text).toContain('wedding_notifications_last_hour{provider="mock",status="sent"} 3');
    expect(text).not.toContain('private-phone');
    const failure = await metrics.render({
      query: async () => {
        throw new Error('private-connection');
      },
    });
    expect(failure).toContain('wedding_database_available 0');
    expect(failure).not.toContain('private-connection');
  });
});
const url = process.env.TEST_DATABASE_URL;
if (process.env.CI && !url) throw new Error('CI requires metrics test database');
if (url && (process.env.NODE_ENV !== 'test' || !new URL(url).pathname.endsWith('_test')))
  throw new Error('Metrics tests require isolated *_test database');
describe.skipIf(!url)('monitoring database aggregates', () => {
  const db = createDatabase(url!);
  afterAll(() => db.end());
  it('runs actual PostgreSQL queue and delivery aggregates with the app identity', async () => {
    const text = await new Metrics().render(db);
    expect(text).toContain('wedding_database_available 1');
    expect(text).toContain('wedding_job_queue_depth{queue="reports",status="pending"}');
    expect(text).toContain('wedding_notifications_last_hour{provider="meta",status="failed"}');
  });
});
