import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';

describe('application scaffold', () => {
  it('exposes a minimal liveness response without identifying the framework', async () => {
    const response = await request(createApp()).get('/healthz');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('does not accept mutations on the liveness endpoint', async () => {
    const response = await request(createApp()).post('/healthz');
    expect(response.status).toBe(404);
  });
});
