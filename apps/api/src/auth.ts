import { Router } from 'express';
import type { CookieOptions, RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { emptyBodySchema } from '@wedding-planner/shared';
import type { AppConfig } from './config.js';
import { ApiError, asyncHandler } from './errors.js';
import type { AuthService, Session } from './services/auth.js';

export function cookieNames(config: AppConfig) {
  const prefix = config.cookieSecure ? '__Host-' : '';
  return { refresh: prefix + 'wp_refresh', csrf: prefix + 'wp_csrf' };
}
export function requireAuth(auth: AuthService): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    const header = req.get('authorization') ?? '';
    if (!/^Bearer [^\s]{1,4096}$/i.test(header))
      throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in again');
    res.locals.actor = await auth.authenticate(header.slice(7));
    next();
  });
}
export function authRouter(auth: AuthService, config: AppConfig) {
  const router = Router();
  router.use(cookieParser());
  const names = cookieNames(config);
  const options: CookieOptions = { secure: config.cookieSecure, sameSite: 'strict', path: '/' };
  const clear = (res: Parameters<RequestHandler>[1]) => {
    res.clearCookie(names.refresh, { ...options, httpOnly: true });
    res.clearCookie(names.csrf, { ...options, httpOnly: false });
  };
  const sendSession = (res: Parameters<RequestHandler>[1], session: Session) => {
    res.cookie(names.refresh, session.refreshToken, {
      ...options,
      httpOnly: true,
      expires: session.expiresAt,
    });
    res.cookie(names.csrf, session.csrfToken, {
      ...options,
      httpOnly: false,
      expires: session.expiresAt,
    });
    res.json({ accessToken: session.accessToken, user: session.user });
  };
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.authRateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new ApiError(429, 'RATE_LIMITED', 'Too many attempts; try again later')),
  });
  router.post(
    '/signup',
    limit,
    asyncHandler(async (req, res) => {
      res.status(202).json(await auth.signup(req.body, res.locals.requestId));
    }),
  );
  router.post(
    '/resend-verification',
    limit,
    asyncHandler(async (req, res) => {
      res.status(202).json(await auth.resendVerification(req.body));
    }),
  );
  router.post(
    '/verify-email',
    limit,
    asyncHandler(async (req, res) => {
      res.json(await auth.verifyEmail(req.body, res.locals.requestId));
    }),
  );
  router.post(
    '/login',
    limit,
    asyncHandler(async (req, res) => {
      sendSession(res, await auth.login(req.body, res.locals.requestId));
    }),
  );
  router.post(
    '/refresh',
    limit,
    asyncHandler(async (req, res) => {
      emptyBodySchema.parse(req.body ?? {});
      try {
        sendSession(
          res,
          await auth.refresh(
            req.cookies[names.refresh],
            req.get('X-CSRF-Token'),
            res.locals.requestId,
          ),
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) clear(res);
        throw error;
      }
    }),
  );
  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      emptyBodySchema.parse(req.body ?? {});
      try {
        await auth.logout(
          req.cookies[names.refresh],
          req.get('X-CSRF-Token'),
          res.locals.requestId,
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) clear(res);
        throw error;
      }
      clear(res);
      res.status(204).end();
    }),
  );
  router.get('/me', requireAuth(auth), (_req, res) => {
    res.json({ user: res.locals.actor.user });
  });
  return router;
}
