import { Router } from 'express';
import { requireAuth } from './auth.js';
import { requireWeddingRole } from './authorization.js';
import { asyncHandler } from './errors.js';
import type { AuthService } from './services/auth.js';
import type { AuthorizationService } from './services/authorization.js';
import type { FeatureFlagService } from './services/feature-flags.js';
export function featureFlagRouter(
  auth: AuthService,
  access: AuthorizationService,
  flags: FeatureFlagService,
) {
  const router = Router();
  router.use(requireAuth(auth));
  router.get(
    '/:weddingId/flags',
    requireWeddingRole(access),
    asyncHandler(async (req, res) => {
      res.json(await flags.get(String(req.params.weddingId), res.locals.actor.userId));
    }),
  );
  router.put(
    '/:weddingId/flags/:name',
    requireWeddingRole(access, 'owner'),
    asyncHandler(async (req, res) => {
      res.json(
        await flags.set(
          String(req.params.weddingId),
          res.locals.actor.userId,
          req.params.name,
          req.body,
          res.locals.requestId,
        ),
      );
    }),
  );
  return router;
}
