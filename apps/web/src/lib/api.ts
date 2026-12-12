import { configuredBackendOrigin } from './endpoints';
export interface User {
  id: string;
  displayName: string;
  email: string;
}
interface AuthResult {
  accessToken: string;
  user: User;
}
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
let accessToken: string | null = null;
let activeUserId: string | null = null;
let epoch = 0;
let localSessionQueue: Promise<unknown> = Promise.resolve();
async function sessionLock<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks)
    return await navigator.locks.request('wedding-planner-refresh', work);
  const result = localSessionQueue.then(work);
  localSessionQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
let refreshPending: Promise<User> | null = null;
const listeners = new Set<(user: User | null) => void>();
const channel =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('wedding-planner-session')
    : null;
export function onSession(listener: (user: User | null) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function assign(result: AuthResult | null) {
  if (!result || result.user.id !== activeUserId) epoch++;
  activeUserId = result?.user.id ?? null;
  accessToken = result?.accessToken ?? null;
  for (const listener of listeners) listener(result?.user ?? null);
}
channel?.addEventListener('message', (event) => {
  if (event.data === 'logout') assign(null);
  else if (event.data === 'changed') void refreshSession().catch(() => assign(null));
});
export function csrfToken() {
  if (typeof document === 'undefined') return null;
  for (const name of ['__Host-wp_csrf', 'wp_csrf']) {
    const part = document.cookie
      .split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(name + '='));
    if (part) return part.slice(name.length + 1);
  }
  return null;
}
function endpoint(path: string) {
  if (!path.startsWith('/api/') || path.startsWith('//'))
    throw new Error('Use a same-origin API path');
  return path;
}
async function failure(response: Response) {
  let body: { error?: { code?: string; message?: string } } = {};
  try {
    body = await response.json();
  } catch {
    /* Never display raw server text. */
  }
  return new ApiError(
    response.status,
    body.error?.code ?? 'REQUEST_FAILED',
    body.error?.message ?? 'The request could not be completed',
  );
}
async function refresh() {
  const version = epoch;
  const csrf = csrfToken();
  if (!csrf) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue');
  const response = await fetch('/api/auth/refresh', {
    method: 'POST',
    credentials: 'include',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: '{}',
  });
  if (!response.ok) throw await failure(response);
  const result = (await response.json()) as AuthResult;
  if (version !== epoch) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue');
  assign(result);
  return result.user;
}
export function refreshSession() {
  if (!refreshPending) {
    const work = () => refresh();
    refreshPending = sessionLock(work)
      .catch((error) => {
        if (error instanceof ApiError && error.status === 401) assign(null);
        throw error;
      })
      .finally(() => {
        refreshPending = null;
      });
  }
  return refreshPending;
}
export async function login(input: unknown) {
  return sessionLock(async () => {
    const result = await publicApi<AuthResult>('/api/auth/login', input);
    assign(result);
    channel?.postMessage('changed');
    return result.user;
  });
}
export async function logout() {
  return sessionLock(async () => {
    const csrf = csrfToken();
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
      body: '{}',
    });
    if (!response.ok) throw await failure(response);
    assign(null);
    channel?.postMessage('logout');
  });
}
export async function publicApi<T>(path: string, input: unknown): Promise<T> {
  const response = await fetch(endpoint(path), {
    method: 'POST',
    credentials: 'include',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await failure(response);
  return response.json() as Promise<T>;
}
async function request(
  path: string,
  init: RequestInit = {},
  retried = false,
  binary = false,
): Promise<Response> {
  endpoint(path);
  if (!accessToken) await refreshSession();
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', 'Bearer ' + accessToken);
  const response = await fetch(
    binary && configuredBackendOrigin ? configuredBackendOrigin + endpoint(path) : endpoint(path),
    {
      ...init,
      headers,
      credentials: binary && configuredBackendOrigin ? 'omit' : 'include',
      redirect: 'error',
    },
  );
  if (response.status === 401 && !retried) {
    await refreshSession();
    return request(path, init, true, binary);
  }
  if (!response.ok) {
    if (response.status === 401) assign(null);
    throw await failure(response);
  }
  return response;
}
export async function api<T>(path: string, init: RequestInit = {}, binary = false): Promise<T> {
  const response = await request(path, init, false, binary);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
export function json<T>(path: string, method: string, body: unknown) {
  return api<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
export async function download(path: string) {
  return (await request(path, {}, false, true)).blob();
}
export async function upload<T>(path: string, data: Blob, type: string, filename?: string) {
  return api<T>(
    path,
    {
      method: 'POST',
      headers: { 'Content-Type': type, ...(filename ? { 'X-Filename': filename } : {}) },
      body: data,
    },
    true,
  );
}
export async function socketToken() {
  if (!accessToken) await refreshSession();
  return accessToken!;
}
