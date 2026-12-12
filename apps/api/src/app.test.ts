import { Writable } from 'node:stream';
import express from 'express';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { createLogger, safeErrorCode } from './logger.js';
import { errorHandler } from './errors.js';
import { testConfig } from '../test/config.js';

describe('HTTP security baseline', () => {
  const build = () => createApp({ config: testConfig() });

  it('exposes liveness without disclosing the framework and emits a server-generated request ID', async () => {
    const response = await request(build())
      .get('/healthz')
      .set('X-Request-Id', 'client-controlled');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect((await request(build()).post('/healthz')).status).toBe(404);
  });

  it('reports database readiness independently of process liveness without exposing connection errors', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const app = createApp({ config: testConfig(), database: { query } });
    expect((await request(app).get('/readyz')).status).toBe(200);
    query.mockRejectedValue(new Error('sensitive-database-detail'));
    const response = await request(app).get('/readyz');
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain('sensitive');
    expect((await request(app).get('/healthz')).status).toBe(200);
    expect((await request(build()).get('/readyz')).status).toBe(503);
  });

  it('permits only explicitly allowed browser origins', async () => {
    const app = build();
    const allowed = await request(app)
      .options('/api/example')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST');
    expect(allowed.status).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    const denied = await request(app)
      .get('/healthz')
      .set('Origin', 'https://untrusted.example.test');
    expect(denied.status).toBe(403);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    expect(denied.body.error.code).toBe('ORIGIN_DENIED');
  });

  it('rejects malformed JSON and oversized bodies safely', async () => {
    const app = build();
    const malformed = await request(app)
      .post('/api/missing')
      .set('Content-Type', 'application/json')
      .send('{broken');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_JSON');
    const oversized = await request(app)
      .post('/api/missing')
      .send({ value: 'x'.repeat(66000) });
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe('BODY_TOO_LARGE');
  });

  it('limits request bursts without breaking health checks', async () => {
    const app = createApp({ config: testConfig({ RATE_LIMIT_MAX: '2' }) });
    expect((await request(app).get('/api/missing')).status).toBe(404);
    expect((await request(app).get('/api/missing')).status).toBe(404);
    const denied = await request(app).get('/api/missing');
    expect(denied.status).toBe(429);
    expect(denied.body.error.code).toBe('RATE_LIMITED');
    expect(denied.headers['retry-after']).toBeDefined();
    expect((await request(app).get('/healthz')).status).toBe(200);
  });

  it('sets HSTS in production and never returns internal error details or stacks', async () => {
    const app = createApp({
      config: testConfig({ NODE_ENV: 'production' }),
      logger: createLogger('silent'),
    });
    expect((await request(app).get('/healthz')).headers['strict-transport-security']).toContain(
      'max-age=31536000',
    );
    const failing = express();
    failing.use((_req, res, next) => {
      res.locals.requestId = 'test-request';
      next();
    });
    failing.get('/failure', () => {
      throw new Error('private-internal-detail');
    });
    failing.use(errorHandler(createLogger('silent')));
    const response = await request(failing).get('/failure');
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(response.text).not.toContain('private-internal-detail');
    expect(response.text).not.toContain('stack');
  });

  it('keeps tokens, cookies, phones, email, request bodies, and raw URLs out of structured logs', async () => {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(String(chunk));
        callback();
      },
    });
    const logger = createLogger('info', stream);
    const app = createApp({ config: testConfig(), logger });
    await request(app)
      .post('/api/private-email@example.test?token=private-query-token')
      .set('Authorization', 'Bearer private-access-token')
      .set('Cookie', 'refresh=private-cookie-token')
      .send({
        email: 'private-email@example.test',
        phone: '+12025550101',
        password: 'private-password',
      });
    logger.info({
      password: 'private-password',
      token: 'private-access-token',
      email: 'private-email@example.test',
      phone: '+12025550101',
      body: { data: 'private-body' },
    });
    const output = chunks.join('');
    for (const value of [
      'private-email',
      '+12025550101',
      'private-password',
      'private-access-token',
      'private-cookie-token',
      'private-query-token',
      'private-body',
    ])
      expect(output).not.toContain(value);
    expect(output).toContain('http_request');
    expect(output).toContain('[REDACTED]');
    expect(safeErrorCode({ code: '+12025550101' })).toBe('UNKNOWN');
    expect(safeErrorCode({ code: '12025550101' })).toBe('UNKNOWN');
  });
});
