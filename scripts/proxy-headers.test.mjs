import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyHeaders, validClientIp } from './proxy-headers.mjs';
test('the proxy overwrites client-supplied trust headers without consuming a body', () => {
  const secret = 'ab'.repeat(32),
    request = new Request('https://site.vercel.app/api/auth/login', {
      method: 'POST',
      headers: {
        'x-planner-proxy-auth': 'forged',
        'x-planner-client-ip': '198.51.100.99',
        Cookie: 'wp_csrf=synthetic',
        'Content-Type': 'application/json',
      },
      body: '{"synthetic":true}',
    });
  const headers = proxyHeaders(request, secret, '2001:db8::1');
  assert.equal(headers.get('x-planner-proxy-auth'), secret);
  assert.equal(headers.get('x-planner-client-ip'), '2001:db8::1');
  assert.equal(headers.get('Cookie'), 'wp_csrf=synthetic');
  assert.equal(request.bodyUsed, false);
  assert.throws(() => proxyHeaders(request, 'missing', '192.0.2.1'));
  assert.throws(() => proxyHeaders(request, secret, 'spoof, 192.0.2.1'));
});
test('trusted client addresses must be valid bounded IPv4 or IPv6 values', () => {
  for (const ip of ['192.0.2.1', '0.0.0.0', '2001:db8::1', '::ffff:192.0.2.1'])
    assert.equal(validClientIp(ip), true, ip);
  for (const ip of [
    '999.1.1.1',
    '1.2.3',
    'hostname.test',
    '2001:::1',
    '[::1]',
    '::1]/path#[',
    '::1%eth0',
    '1.2.3.4\r\nInjected: true',
    undefined,
  ])
    assert.equal(validClientIp(ip), false, String(ip));
});
