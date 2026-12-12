import { spawnSync } from 'node:child_process';
const env = process.env;
try {
  const url = new URL(env.MIGRATION_DATABASE_URL ?? '');
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname.endsWith('.render.com') ||
    url.pathname !== '/wedding' ||
    decodeURIComponent(url.username) !== 'wedding_migrator' ||
    !url.password ||
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '')
  )
    throw new Error('Invalid migration context');
  url.searchParams.set('sslmode', 'verify-full');
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,size=16m',
      '--env',
      'MIGRATION_DATABASE_URL',
      'ghcr.io/ctrlalthamza/wedding-planner-migrate:sha-' + env.GITHUB_SHA,
    ],
    { env: { ...env, MIGRATION_DATABASE_URL: url.toString() }, stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error('Migration failed');
  console.log('Versioned migrations applied with the migration role.');
} catch {
  console.error('Migration failed. Check the protected migration secret, role and database.');
  process.exitCode = 1;
}
