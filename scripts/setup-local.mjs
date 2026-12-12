import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const rootEnv = new URL('../.env', import.meta.url);
const apiEnv = new URL('../apps/api/.env', import.meta.url);

if (existsSync(rootEnv) || existsSync(apiEnv)) {
  console.error('An environment file already exists. Existing credentials were left unchanged.');
  process.exitCode = 1;
} else {
  const secret = () => randomBytes(32).toString('hex');
  const appPassword = secret();
  const migrationPassword = secret();
  const jwtSecret = secret();
  const phoneKey = secret();
  const reportSecret = secret();
  const metricsToken = secret();
  const root = [
    `POSTGRES_PASSWORD=${secret()}`,
    `APP_DATABASE_PASSWORD=${appPassword}`,
    `MIGRATION_DATABASE_PASSWORD=${migrationPassword}`,
    `JWT_SECRET=${jwtSecret}`,
    `PHONE_ENCRYPTION_KEY=${phoneKey}`,
    `REPORT_SIGNING_SECRET=${reportSecret}`,
    `METRICS_TOKEN=${metricsToken}`,
    'WEB_PORT=8080',
    '',
  ].join('\n');
  const api = [
    'NODE_ENV=development',
    'PORT=3000',
    `DATABASE_URL=postgres://wedding_app:${appPassword}@localhost:5432/wedding`,
    `MIGRATION_DATABASE_URL=postgres://wedding_migrator:${migrationPassword}@localhost:5432/wedding`,
    'WEB_ORIGIN=http://localhost:5173',
    `JWT_SECRET=${jwtSecret}`,
    `PHONE_ENCRYPTION_KEY=${phoneKey}`,
    `REPORT_SIGNING_SECRET=${reportSecret}`,
    `METRICS_TOKEN=${metricsToken}`,
    'NOTIFICATION_PROVIDER=mock',
    'COOKIE_SECURE=true',
    '',
  ].join('\n');
  writeFileSync(rootEnv, root, { flag: 'wx', mode: 0o600 });
  writeFileSync(apiEnv, api, { flag: 'wx', mode: 0o600 });
  console.log('Created local environment files with independent random credentials.');
}
