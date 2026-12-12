import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { testEnvironment } from '../test/config.js';

describe('environment validation', () => {
  it('refuses missing secrets, unsupported protocols, wildcard origins and unsafe proxy trust', () => {
    for (const overrides of [
      { JWT_SECRET: '' },
      { PHONE_ENCRYPTION_KEY: 'invalid' },
      { DATABASE_URL: 'https://example.test' },
      { WEB_ORIGIN: '*' },
      { WEB_ORIGIN: 'http://public.example.test' },
      { WEB_ORIGIN: 'https://example.test/path' },
      { TRUST_PROXY_HOPS: 'true' },
      { TRUST_PROXY_HOPS: '3' },
      { PORT: '0' },
    ])
      expect(() => loadConfig(testEnvironment(overrides))).toThrow();
  });

  it('requires secure cookies in production and supports explicit origin allowlists', () => {
    expect(() =>
      loadConfig(testEnvironment({ NODE_ENV: 'production', COOKIE_SECURE: 'false' })),
    ).toThrow();
    expect(
      loadConfig(
        testEnvironment({ WEB_ORIGIN: 'https://planner.example.test,http://localhost:5173' }),
      ).webOrigins,
    ).toEqual(['https://planner.example.test', 'http://localhost:5173']);
  });
});
