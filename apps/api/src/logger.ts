import pino from 'pino';
import type { DestinationStream } from 'pino';

export function createLogger(
  level: 'info' | 'debug' | 'silent' = 'info',
  destination?: DestinationStream,
) {
  return pino(
    {
      level,
      base: null,
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: {
        paths: [
          'password',
          'token',
          'accessToken',
          'refreshToken',
          'verificationToken',
          'invitationToken',
          'csrfToken',
          'phone',
          'email',
          'authorization',
          'cookie',
          'headers',
          'body',
          'req',
          'res',
          'config',
          'databaseUrl',
          'jwtSecret',
          'metricsToken',
          'proxySharedSecret',
          'METRICS_TOKEN',
          'PROXY_SHARED_SECRET',
          'phoneEncryptionKey',
          'reportSigningSecret',
          '*.password',
          '*.token',
          '*.phone',
          '*.email',
        ],
        censor: '[REDACTED]',
      },
    },
    destination,
  );
}

export function safeErrorCode(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    (/^[A-Z0-9]{5}$/.test(error.code) ||
      ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', 'EAI_AGAIN'].includes(
        error.code,
      ))
  )
    return error.code;
  return 'UNKNOWN';
}
