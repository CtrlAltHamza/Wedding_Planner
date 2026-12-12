export function validClientIp(value) {
  if (typeof value !== 'string' || !value || value.length > 45) return false;
  if (value.includes(':')) {
    if (!/^[0-9a-fA-F:.]+$/.test(value)) return false;
    try {
      return !value.includes('%') && new URL('http://[' + value + ']/').hostname.startsWith('[');
    } catch {
      return false;
    }
  }
  return (
    /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(value) &&
    value.split('.').every((part) => Number(part) <= 255)
  );
}
export function proxyHeaders(request, secret, clientIp) {
  if (!/^[a-fA-F0-9]{64}$/.test(secret ?? '')) throw new Error('Proxy secret is missing');
  if (!validClientIp(clientIp)) throw new Error('Trusted client address is unavailable');
  const headers = new Headers(request.headers);
  headers.delete('x-planner-proxy-auth');
  headers.delete('x-planner-client-ip');
  headers.set('x-planner-proxy-auth', secret);
  headers.set('x-planner-client-ip', clientIp);
  return headers;
}
