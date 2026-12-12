import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';
const base = __ENV.BASE_URL || 'http://localhost:8080';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base))
  throw new Error('Load tests require an isolated localhost stack.');
const failures = new Rate('planner_failures');
export const options = {
  stages: [
    { duration: '10s', target: 1 },
    { duration: '15s', target: 3 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    planner_failures: ['rate<0.01'],
    'http_req_duration{operation:login}': ['p(95)<2000'],
    'http_req_duration{operation:expenses}': ['p(95)<1000'],
  },
};
const send = (method, path, body, token, tags = {}) =>
  http.request(method, base + path, body === null ? null : JSON.stringify(body), {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    tags,
  });
function required(response, status) {
  if (response.status !== status)
    throw new Error('Synthetic setup failed with status ' + response.status);
  return response.json();
}
export function setup() {
  const email = 'load-' + Date.now() + '-' + Math.floor(Math.random() * 1e9) + '@example.test',
    password = 'Synthetic9!Load';
  const signup = required(
    send('POST', '/api/auth/signup', { email, password, displayName: 'Synthetic Load' }, null),
    202,
  );
  if (!signup.developmentVerificationUrl)
    throw new Error('Load tests require development mock email.');
  required(
    send(
      'POST',
      '/api/auth/verify-email',
      { token: signup.developmentVerificationUrl.split('token=')[1] },
      null,
    ),
    200,
  );
  const session = required(send('POST', '/api/auth/login', { email, password }, null), 200);
  const wedding = required(
    send(
      'POST',
      '/api/weddings',
      {
        name: 'Synthetic load wedding',
        weddingDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      },
      session.accessToken,
    ),
    201,
  );
  const event = required(
    send(
      'POST',
      '/api/weddings/' + wedding.id + '/events',
      { name: 'Synthetic event', startsAt: new Date(Date.now() + 7 * 86400000).toISOString() },
      session.accessToken,
    ),
    201,
  );
  return { email, password, token: session.accessToken, weddingId: wedding.id, eventId: event.id };
}
export default function (data) {
  const login = send(
    'POST',
    '/api/auth/login',
    { email: data.email, password: data.password },
    null,
    { operation: 'login' },
  );
  const ok = check(login, { 'login succeeds': (r) => r.status === 200 });
  failures.add(!ok);
  if (!ok) {
    sleep(1);
    return;
  }
  const token = login.json('accessToken'),
    path = '/api/weddings/' + data.weddingId + '/expenses';
  failures.add(
    !check(
      send(
        'POST',
        path,
        {
          eventId: data.eventId,
          description: 'Synthetic expense',
          amountMinor: 100,
          category: 'other',
        },
        token,
        { operation: 'expenses' },
      ),
      { 'expense write succeeds': (r) => r.status === 201 },
    ),
  );
  failures.add(
    !check(send('GET', path, null, token, { operation: 'expenses' }), {
      'expense list succeeds': (r) => r.status === 200,
    }),
  );
  const prefix = login.cookies['__Host-wp_refresh'] ? '__Host-wp_' : 'wp_',
    refresh = login.cookies[prefix + 'refresh']?.[0]?.value,
    csrf = login.cookies[prefix + 'csrf']?.[0]?.value;
  if (refresh && csrf)
    http.post(base + '/api/auth/logout', '{}', {
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
        Cookie: prefix + 'refresh=' + refresh + '; ' + prefix + 'csrf=' + csrf,
      },
      tags: { operation: 'logout' },
    });
  sleep(1);
}
export function teardown(data) {
  if (send('DELETE', '/api/weddings/' + data.weddingId, null, data.token).status !== 204)
    throw new Error('Synthetic wedding cleanup failed.');
}
