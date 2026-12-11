import { z } from 'zod';

const secret = z.string().regex(/^[a-fA-F0-9]{64}$/);
const environment = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
      .string()
      .url()
      .refine((v) => /^postgres(?:ql)?:\/\//.test(v)),
    JWT_SECRET: secret,
    PHONE_ENCRYPTION_KEY: secret,
    REPORT_SIGNING_SECRET: secret,
    WEB_ORIGIN: z.string().default('http://localhost:5173'),
    COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(2).default(0),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(120),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.COOKIE_SECURE !== 'true') {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message: 'Production cookies must be secure',
      });
    }
    const origins = env.WEB_ORIGIN.split(',').map((o) => o.trim());
    if (
      origins.length > 8 ||
      origins.some((origin) => {
        try {
          const url = new URL(origin);
          return (
            url.origin !== origin ||
            (url.protocol !== 'https:' &&
              !(
                url.protocol === 'http:' &&
                ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
              ))
          );
        } catch {
          return true;
        }
      })
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['WEB_ORIGIN'],
        message: 'Use explicit HTTPS origins or local development origins',
      });
    }
  });

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = environment.parse(env);
  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    jwtSecret: parsed.JWT_SECRET,
    phoneEncryptionKey: parsed.PHONE_ENCRYPTION_KEY,
    reportSigningSecret: parsed.REPORT_SIGNING_SECRET,
    webOrigins: parsed.WEB_ORIGIN.split(',').map((o) => o.trim()),
    cookieSecure: parsed.COOKIE_SECURE === 'true',
    trustProxyHops: parsed.TRUST_PROXY_HOPS,
    rateLimitMax: parsed.RATE_LIMIT_MAX,
  };
}

export type AppConfig = ReturnType<typeof loadConfig>;
