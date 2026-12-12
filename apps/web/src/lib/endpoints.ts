export function backendOrigin(value: string | undefined) {
  if (!value) return undefined;
  const url = new URL(value),
    local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Use a trusted backend origin');
  return url.origin;
}
export const configuredBackendOrigin = backendOrigin(import.meta.env.VITE_API_ORIGIN);
