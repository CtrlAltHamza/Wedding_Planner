import { ipAddress, next } from '@vercel/functions';
import { proxyHeaders } from './scripts/proxy-headers.mjs';
export const config = { matcher: '/api/:path*' };
export default function middleware(request) {
  try {
    return next({
      request: {
        headers: proxyHeaders(request, process.env.PROXY_SHARED_SECRET, ipAddress(request)),
      },
    });
  } catch {
    return Response.json(
      { error: { code: 'PROXY_NOT_READY', message: 'The API connection is not configured yet.' } },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
}
