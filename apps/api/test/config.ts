import { randomBytes } from 'node:crypto';
import { loadConfig } from '../src/config.js';

export function testEnvironment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const secret = () => randomBytes(32).toString('hex');
  return {
    NODE_ENV: 'test',
    PORT: '3000',
    DATABASE_URL: 'postgres://fixture:fixture@127.0.0.1:5432/unused_test',
    JWT_SECRET: secret(),
    PHONE_ENCRYPTION_KEY: secret(),
    REPORT_SIGNING_SECRET: secret(),
    WEB_ORIGIN: 'http://localhost:5173',
    COOKIE_SECURE: 'true',
    ...(overrides.NODE_ENV === 'production'
      ? {
          EMAIL_PROVIDER: 'smtp',
          EMAIL_FROM: 'noreply@example.com',
          SMTP_HOST: 'smtp.example.test',
          SMTP_USER: 'fixture',
          SMTP_PASSWORD: 'synthetic-only-password',
        }
      : {}),
    ...overrides,
  };
}

export function testConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig(testEnvironment(overrides));
}
