import test from 'node:test';
import assert from 'node:assert/strict';
import { renderOrigin, vercelConfiguration } from './deployment-config.mjs';
test('deployment origins reject credentials, insecure URLs and arbitrary proxy destinations', () => {
  assert.equal(
    renderOrigin('https://wedding-api.onrender.com'),
    'https://wedding-api.onrender.com',
  );
  for (const value of [
    undefined,
    'http://wedding-api.onrender.com',
    'https://example.com',
    'https://a.onrender.com.evil.test',
    'https://user:password@a.onrender.com',
    'https://a.onrender.com/path',
    'https://a.onrender.com?key=secret',
    'https://a.onrender.com:444',
    'javascript:alert(1)',
  ])
    assert.throws(() => renderOrigin(value));
});
test('Vercel proxies first-party API sessions, disables personalized caching and connects chat directly', () => {
  const config = vercelConfiguration('https://wedding-api.onrender.com');
  assert.equal(config.rewrites[2].source, '/api/:path*');
  assert.equal(config.rewrites[2].destination, 'https://wedding-api.onrender.com/api/:path*');
  assert.equal(config.rewrites.at(-1).destination, '/index.html');
  assert.equal(config.git.deploymentEnabled, false);
  const security = config.headers[0].headers.find(
    (header) => header.key === 'Content-Security-Policy',
  ).value;
  assert.match(
    security,
    /connect-src 'self' https:\/\/wedding-api.onrender.com wss:\/\/wedding-api.onrender.com/,
  );
  assert.match(security, /script-src 'self';/);
  assert.doesNotMatch(security, /script-src[^;]*unsafe-inline/);
  assert(config.headers[1].headers.every((header) => /no-store/.test(header.value)));
  assert.match(config.buildCommand, /VITE_API_ORIGIN/);
});
