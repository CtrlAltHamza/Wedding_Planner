import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from './auth.js';
import { requireWeddingRole } from './authorization.js';
import { ApiError, asyncHandler } from './errors.js';
import type { AuthService } from './services/auth.js';
import type { AuthorizationService } from './services/authorization.js';
import type { ReminderService } from './services/reminders.js';

export function reminderRouter(
  auth: AuthService,
  access: AuthorizationService,
  service: ReminderService,
) {
  const router = Router();
  router.use('/:weddingId', requireAuth(auth), requireWeddingRole(access));
  const edit = requireWeddingRole(access, 'editor');
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.actor.userId,
    handler: (_req, _res, next) =>
      next(new ApiError(429, 'RATE_LIMITED', 'Too many reminder requests')),
  });
  router.get(
    '/:weddingId/events/:eventId/reminder-preview',
    edit,
    asyncHandler(async (req, res) => {
      res.json(
        await service.preview(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.eventId),
        ),
      );
    }),
  );
  router.get(
    '/:weddingId/reminders',
    asyncHandler(async (req, res) => {
      res.json(
        await service.list(String(req.params.weddingId), res.locals.actor.userId, req.query),
      );
    }),
  );
  router.post(
    '/:weddingId/reminders',
    edit,
    limit,
    asyncHandler(async (req, res) => {
      res
        .status(201)
        .json(
          await service.create(
            String(req.params.weddingId),
            res.locals.actor.userId,
            req.body,
            res.locals.requestId,
          ),
        );
    }),
  );
  router.delete(
    '/:weddingId/reminders/:id',
    edit,
    limit,
    asyncHandler(async (req, res) => {
      await service.cancel(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.id),
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  router.get(
    '/:weddingId/reminders/:id/deliveries',
    asyncHandler(async (req, res) => {
      res.json(
        await service.deliveries(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.id),
          req.query,
        ),
      );
    }),
  );
  return router;
}
export function metaWebhookRouter(service: ReminderService) {
  const router = Router();
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      res.type('text/plain').send(service.verifySubscription(req.query));
    }),
  );
  router.post(
    '/',
    express.raw({ type: 'application/json', limit: '64kb' }),
    asyncHandler(async (req, res) => {
      await service.webhook(req.body, req.get('X-Hub-Signature-256'));
      res.status(200).json({ received: true });
    }),
  );
  return router;
}
