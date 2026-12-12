import { Metrics } from './metrics.js';
import { featureFlagRouter } from './feature-flags.js';
import type { FeatureFlagService } from './services/feature-flags.js';
import { trustedFrontendProxy } from './proxy.js';
import { reportRouter } from './reports.js';
import type { ReportService } from './services/reports.js';
import { reminderRouter, metaWebhookRouter } from './reminders.js';
import type { ReminderService } from './services/reminders.js';
import { chatRouter } from './chat.js';
import type { ChatService } from './services/chat.js';
import { expenseRouter } from './expenses.js';
import type { ExpenseService } from './services/expenses.js';
import { coreRouter } from './core.js';
import { openApiDocument } from './openapi.js';
import type { CoreService } from './services/core.js';
import { membershipRouter } from './authorization.js';
import type { AuthorizationService } from './services/authorization.js';
import { authRouter } from './auth.js';
import type { AuthService } from './services/auth.js';
import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import type { Logger } from 'pino';
import type { AppConfig } from './config.js';
import { ApiError, errorHandler } from './errors.js';
import { createLogger, safeErrorCode } from './logger.js';

export interface AppDependencies {
  config: AppConfig;
  authService?: AuthService;
  authorization?: AuthorizationService;
  coreService?: CoreService;
  expenses?: ExpenseService;
  chat?: ChatService;
  reminders?: ReminderService;
  reports?: ReportService;
  flags?: FeatureFlagService;
  database?: { query: (text: string) => Promise<unknown> };
  logger?: Logger;
}

export function createApp({
  config,
  database,
  authService,
  authorization,
  coreService,
  expenses,
  chat,
  reminders,
  reports,
  flags,
  logger = createLogger(config.nodeEnv === 'test' ? 'silent' : 'info'),
}: AppDependencies) {
  const app = express();
  const metrics = new Metrics();
  app.use(metrics.middleware);
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('trust proxy', config.trustProxyHops);
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Cache-Control', 'no-store');
    const start = performance.now();
    res.on('finish', () =>
      logger.info({
        event: 'http_request',
        requestId,
        method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(req.method)
          ? req.method
          : 'OTHER',
        route: typeof req.route?.path === 'string' ? req.route.path : 'unmatched',
        status: res.statusCode,
        durationMs: Math.round((performance.now() - start) * 100) / 100,
      }),
    );
    next();
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: null,
        },
      },
      strictTransportSecurity:
        config.nodeEnv === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use(
    cors({
      credentials: true,
      origin: (origin, callback) => {
        if (!origin || config.webOrigins.includes(origin)) callback(null, true);
        else callback(new ApiError(403, 'ORIGIN_DENIED', 'Origin is not allowed'));
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Filename'],
      exposedHeaders: ['X-Request-Id'],
      maxAge: 600,
    }),
  );
  app.use(trustedFrontendProxy(config.proxySharedSecret));
  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
  app.get('/readyz', async (_req, res) => {
    try {
      if (!database) throw new Error('Database is unavailable');
      await database.query('SELECT 1 FROM public.users LIMIT 0');
      res.json({ status: 'ready' });
    } catch (error) {
      logger.warn({
        event: 'readiness_failed',
        requestId: res.locals.requestId,
        code: safeErrorCode(error),
      });
      res.status(503).json({ status: 'not_ready' });
    }
  });
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.rateLimitMax,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) =>
        next(new ApiError(429, 'RATE_LIMITED', 'Too many requests; try again shortly')),
    }),
  );
  app.get('/metrics', metrics.endpoint(config.metricsToken, database));
  if (reminders && config.metaAppSecret)
    app.use('/api/webhooks/meta', metaWebhookRouter(reminders));
  app.use(express.json({ limit: '64kb', strict: true }));
  if (authService) app.use('/api/auth', authRouter(authService, config));
  if (authService && authorization)
    app.use('/api/weddings', membershipRouter(authService, authorization));
  if (authService && authorization && expenses)
    app.use('/api/weddings', expenseRouter(authService, authorization, expenses));
  if (authService && authorization && chat)
    app.use('/api/weddings', chatRouter(authService, authorization, chat));
  if (authService && authorization && reminders)
    app.use('/api/weddings', reminderRouter(authService, authorization, reminders));
  if (authService && authorization && flags)
    app.use('/api/weddings', featureFlagRouter(authService, authorization, flags));
  if (authService && authorization && reports)
    app.use('/api/weddings', reportRouter(authService, authorization, reports));
  app.get('/api/openapi.json', (_req, res) => res.json(openApiDocument));
  if (authService && authorization && coreService)
    app.use('/api', coreRouter(authService, authorization, coreService));
  app.use((_req, _res, next) =>
    next(new ApiError(404, 'NOT_FOUND', 'The requested resource was not found')),
  );
  app.use(errorHandler(logger));
  return app;
}
