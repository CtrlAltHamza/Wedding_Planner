import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { rateLimit } from 'express-rate-limit';
import { trustedFrontendProxy } from './proxy.js';
import { errorHandler } from './errors.js';
import { createLogger } from './logger.js';
const secret = 'ab'.repeat(32);
function fixture(enabled = true) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(trustedFrontendProxy(enabled ? secret : undefined));
  app.use(rateLimit({ windowMs: 60000, limit: 2, standardHeaders: false, legacyHeaders: false }));
  app.get('/test', (req, res) => res.json({ ip: req.ip }));
  app.use(errorHandler(createLogger('silent')));
  return app;
}
describe('authenticated Vercel proxy addresses', () => {
  it('overrides client addresses only with the shared proof and applies per-client limits', async () => {
    const app = fixture();
    for (let i = 0; i < 2; i++)
      expect(
        (
          await request(app)
            .get('/test')
            .set('X-Planner-Proxy-Auth', secret)
            .set('X-Planner-Client-IP', '192.0.2.1')
        ).status,
      ).toBe(200);
    expect(
      (
        await request(app)
          .get('/test')
          .set('X-Planner-Proxy-Auth', secret)
          .set('X-Planner-Client-IP', '192.0.2.1')
      ).status,
    ).toBe(429);
    const response = await request(app)
      .get('/test')
      .set('X-Planner-Proxy-Auth', secret)
      .set('X-Planner-Client-IP', '2001:db8::1');
    expect(response.status).toBe(200);
    expect(response.body.ip).toBe('2001:db8::1');
  });
  it('rejects spoofed, duplicate, incomplete and malformed trust headers', async () => {
    const app = fixture();
    for (const [proof, ip] of [
      ['forged', '192.0.2.1'],
      ['cd'.repeat(32), '192.0.2.1'],
      [secret, '192.0.2.1, 198.51.100.1'],
      [secret, 'hostname.test'],
      [secret, '999.1.1.1'],
      [secret + ', ' + secret, '192.0.2.1'],
    ]) {
      const response = await request(app)
        .get('/test')
        .set('X-Planner-Proxy-Auth', proof!)
        .set('X-Planner-Client-IP', ip!);
      expect(response.status).toBe(403);
      expect(response.text).not.toContain(secret);
    }
    expect((await request(app).get('/test').set('X-Planner-Client-IP', '192.0.2.1')).status).toBe(
      403,
    );
    expect((await request(app).get('/test').set('X-Planner-Proxy-Auth', secret)).status).toBe(403);
    expect(
      (
        await request(fixture(false))
          .get('/test')
          .set('X-Planner-Proxy-Auth', secret)
          .set('X-Planner-Client-IP', '192.0.2.1')
      ).status,
    ).toBe(403);
  });
  it('keeps the normal one-hop proxy policy for direct Render traffic', async () => {
    const app = fixture();
    const response = await request(app)
      .get('/test')
      .set('X-Forwarded-For', '203.0.113.99, 192.0.2.3');
    expect(response.status).toBe(200);
    expect(response.body.ip).toBe('192.0.2.3');
  });
});
