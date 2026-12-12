import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';

const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test('all declared workspaces have valid manifests and TypeScript configuration', () => {
  const root = json('package.json');
  assert.equal(root.private, true);
  assert.deepEqual(root.workspaces, ['apps/api', 'apps/web', 'packages/shared']);
  for (const path of root.workspaces) {
    const manifest = json(`${path}/package.json`);
    assert.equal(manifest.private, true);
    assert.equal(manifest.type, 'module');
    assert.ok(manifest.scripts.build);
    assert.ok(manifest.scripts.typecheck);
    assert.equal(json(`${path}/tsconfig.json`).extends, '../../tsconfig.base.json');
  }
});

test('secrets and build artifacts are ignored while examples remain trackable', () => {
  const ignore = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').split(/\r?\n/);
  for (const pattern of ['.env', '.env.*', '!.env.example', 'node_modules/', 'dist/', '*.key']) {
    assert.ok(ignore.includes(pattern), pattern);
  }
  const example = readFileSync(new URL('../apps/api/.env.example', import.meta.url), 'utf8');
  for (const name of ['JWT_SECRET', 'PHONE_ENCRYPTION_KEY', 'REPORT_SIGNING_SECRET']) {
    assert.match(example, new RegExp(`^${name}=$`, 'm'));
  }
});

test('foundation policy documents and source entry points exist', () => {
  for (const path of [
    'README.md',
    'LICENSE',
    'SECURITY.md',
    'CONTRIBUTING.md',
    '.nvmrc',
    'eslint.config.mjs',
    '.gitleaks.toml',
    'apps/api/src/server.ts',
    'apps/web/src/main.tsx',
  ]) {
    assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), path);
  }
  assert.equal(json('tsconfig.base.json').compilerOptions.strict, true);
});
