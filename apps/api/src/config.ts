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
    CHAT_MESSAGE_RATE_MAX: z.coerce.number().int().min(1).max(300).default(30),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(20),
    EMAIL_PROVIDER: z.enum(['mock', 'smtp']).default('mock'),
    EMAIL_FROM: z.string().email().max(254).default('noreply@example.test'),
    SMTP_HOST: z.string().min(1).max(253).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_USER: z.string().min(1).max(254).optional(),
    SMTP_PASSWORD: z.string().min(1).max(2000).optional(),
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
    if (
      env.NODE_ENV === 'production' &&
      (env.EMAIL_PROVIDER !== 'smtp' || env.EMAIL_FROM.endsWith('.test'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'Production requires an SMTP sender',
      });
    }
    if (env.EMAIL_PROVIDER === 'smtp' && (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message: 'SMTP credentials are required',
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
    authRateLimitMax: parsed.AUTH_RATE_LIMIT_MAX,
    chatMessageRateMax: parsed.CHAT_MESSAGE_RATE_MAX,
    emailProvider: parsed.EMAIL_PROVIDER,
    emailFrom: parsed.EMAIL_FROM,
    smtpHost: parsed.SMTP_HOST,
    smtpPort: parsed.SMTP_PORT,
    smtpUser: parsed.SMTP_USER,
    smtpPassword: parsed.SMTP_PASSWORD,
  };
}

export type AppConfig = ReturnType<typeof loadConfig>;
