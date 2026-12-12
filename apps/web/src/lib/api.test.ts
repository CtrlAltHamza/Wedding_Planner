import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
const user = {
  id: 'synthetic-user',
  displayName: 'Synthetic planner',
  email: 'synthetic@example.test',
};
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('document', { cookie: '__Host-wp_csrf=synthetic-csrf' });
  vi.stubGlobal('localStorage', {
    setItem: vi.fn(() => {
      throw new Error('Credentials must not be persisted');
    }),
    getItem: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
describe('browser credential handling', () => {
  it('keeps access credentials in module memory, sends Bearer auth and clears the session after CSRF logout', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response({ accessToken: 'memory-token', user }))
      .mockResolvedValueOnce(response({ items: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./api');
    const listener = vi.fn();
    client.onSession(listener);
    await client.login({ email: user.email, password: 'Synthetic9!Password' });
    expect(await client.socketToken()).toBe('memory-token');
    await client.api('/api/weddings');
    const options = fetcher.mock.calls[1]![1];
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer memory-token');
    expect(options.redirect).toBe('error');
    await client.logout();
    expect(fetcher.mock.calls[2]![1].headers['X-CSRF-Token']).toBe('synthetic-csrf');
    expect(listener).toHaveBeenLastCalledWith(null);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(localStorage.getItem).not.toHaveBeenCalled();
  });
  it('coalesces concurrent refreshes and reads CSRF only while holding the browser lock', async () => {
    const lock = vi.fn(async (_name: string, work: () => Promise<unknown>) => work());
    vi.stubGlobal('navigator', { locks: { request: lock } });
    const fetcher = vi.fn(async (path: string) =>
      path.endsWith('/refresh')
        ? response({ accessToken: 'rotated', user })
        : response({ items: [] }),
    );
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./api');
    await Promise.all([client.api('/api/weddings'), client.api('/api/weddings')]);
    expect(fetcher.mock.calls.filter((call) => call[0] === '/api/auth/refresh')).toHaveLength(1);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls).toHaveLength(3);
  });
  it('refreshes once on 401, retries with the new token and stops after a rejected retry', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response({ accessToken: 'first', user }))
      .mockResolvedValueOnce(
        response({ error: { code: 'UNAUTHENTICATED', message: 'Sign in again' } }, 401),
      )
      .mockResolvedValueOnce(response({ accessToken: 'second', user }))
      .mockResolvedValueOnce(response({ value: 1 }));
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./api');
    await client.login({});
    expect(await client.api('/api/weddings')).toEqual({ value: 1 });
    expect(new Headers(fetcher.mock.calls[3]![1].headers).get('Authorization')).toBe(
      'Bearer second',
    );
    fetcher
      .mockResolvedValueOnce(
        response({ error: { code: 'UNAUTHENTICATED', message: 'Sign in again' } }, 401),
      )
      .mockResolvedValueOnce(response({ accessToken: 'third', user }))
      .mockResolvedValueOnce(
        response({ error: { code: 'UNAUTHENTICATED', message: 'Sign in again' } }, 401),
      );
    const listener = vi.fn();
    client.onSession(listener);
    await expect(client.api('/api/weddings')).rejects.toMatchObject({ status: 401 });
    expect(listener).toHaveBeenLastCalledWith(null);
  });
  it('refuses cross-origin paths and never displays raw HTML errors or sends a refresh without CSRF', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./api');
    await expect(client.api('https://evil.example.test')).rejects.toThrow('same-origin');
    expect(fetcher).not.toHaveBeenCalled();
    vi.stubGlobal('document', { cookie: '' });
    await expect(client.refreshSession()).rejects.toMatchObject({ status: 401 });
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(
      new Response('<html>sensitive internal details</html>', { status: 500 }),
    );
    await expect(client.publicApi('/api/auth/signup', {})).rejects.toMatchObject({
      message: 'The request could not be completed',
    });
  });
});
