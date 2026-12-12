export function renderOrigin(value) {
  if (!value) throw new Error('Set RENDER_API_ORIGIN before deploying the frontend.');
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.onrender.com') ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error(
      'RENDER_API_ORIGIN must be an HTTPS onrender.com origin without credentials or a path.',
    );
  return url.origin;
}
export function vercelConfiguration(value) {
  const origin = renderOrigin(value),
    websocket = origin.replace('https:', 'wss:');
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self' " + origin + ' ' + websocket,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
  return {
    framework: 'vite',
    installCommand: 'npm ci --include=dev --no-fund',
    buildCommand:
      'npm run build --workspace @wedding-planner/shared && VITE_API_ORIGIN="$RENDER_API_ORIGIN" npm run build --workspace @wedding-planner/web',
    outputDirectory: 'apps/web/dist',
    git: { deploymentEnabled: false },
    rewrites: [
      { source: '/api/healthz', destination: origin + '/healthz' },
      { source: '/api/readyz', destination: origin + '/readyz' },
      { source: '/api/:path*', destination: origin + '/api/:path*' },
      { source: '/(.*)', destination: '/index.html' },
    ],
    headers: [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'CDN-Cache-Control', value: 'no-store' },
          { key: 'Vercel-CDN-Cache-Control', value: 'no-store' },
        ],
      },
    ],
  };
}
