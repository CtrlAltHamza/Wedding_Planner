import { Router } from 'express';
import type { RequestHandler } from 'express';
import type { WeddingRole } from '@wedding-planner/shared';
import { requireAuth } from './auth.js';
import { asyncHandler } from './errors.js';
import type { AuthService } from './services/auth.js';
import type { AuthorizationService } from './services/authorization.js';

export function requireWeddingRole(
  access: AuthorizationService,
  minimum: WeddingRole = 'viewer',
): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    res.locals.weddingRole = await access.requireRole(
      String(req.params.weddingId),
      res.locals.actor.userId,
      minimum,
    );
    next();
  });
}
export function membershipRouter(auth: AuthService, access: AuthorizationService) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get('/:weddingId/access', requireWeddingRole(access), (_req, res) =>
    res.json({ role: res.locals.weddingRole }),
  );
  router.patch(
    '/:weddingId/members/:userId',
    requireWeddingRole(access, 'owner'),
    asyncHandler(async (req, res) => {
      res.json(
        await access.setMemberRole(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.userId),
          req.body,
          res.locals.requestId,
        ),
      );
    }),
  );
  router.delete(
    '/:weddingId/members/:userId',
    requireWeddingRole(access, 'owner'),
    asyncHandler(async (req, res) => {
      await access.removeMember(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.userId),
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  return router;
}
