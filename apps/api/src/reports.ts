import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from './auth.js';
import { requireWeddingRole } from './authorization.js';
import { ApiError, asyncHandler } from './errors.js';
import type { AuthService } from './services/auth.js';
import type { AuthorizationService } from './services/authorization.js';
import type { ReportService } from './services/reports.js';

export function reportRouter(
  auth: AuthService,
  access: AuthorizationService,
  reports: ReportService,
) {
  const router = Router();
  router.use('/:weddingId/reports', requireAuth(auth), requireWeddingRole(access));
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.actor.userId,
    handler: (_req, _res, next) =>
      next(new ApiError(429, 'RATE_LIMITED', 'Too many report requests')),
  });
  router.get(
    '/:weddingId/reports',
    asyncHandler(async (req, res) => {
      res.json(
        await reports.list(String(req.params.weddingId), res.locals.actor.userId, req.query),
      );
    }),
  );
  router.post(
    '/:weddingId/reports',
    limit,
    asyncHandler(async (req, res) => {
      res
        .status(202)
        .json(
          await reports.create(
            String(req.params.weddingId),
            res.locals.actor.userId,
            req.body,
            res.locals.requestId,
          ),
        );
    }),
  );
  router.get(
    '/:weddingId/reports/:id',
    asyncHandler(async (req, res) => {
      res.json(
        await reports.status(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.id),
        ),
      );
    }),
  );
  router.get(
    '/:weddingId/reports/:id/download',
    asyncHandler(async (req, res) => {
      const file = await reports.download(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.id),
        req.query,
      );
      res
        .attachment(file.filename)
        .type(file.contentType)
        .set('Content-Security-Policy', "sandbox; default-src 'none'")
        .send(file.data);
    }),
  );
  return router;
}
