import { Router } from 'express';
import { requireAuth } from './auth.js';
import { requireWeddingRole } from './authorization.js';
import { asyncHandler } from './errors.js';
import type { AuthService } from './services/auth.js';
import type { AuthorizationService } from './services/authorization.js';
import type { CoreService, Collection } from './services/core.js';

export function coreRouter(auth: AuthService, access: AuthorizationService, core: CoreService) {
  const router = Router();
  router.use(requireAuth(auth));
  router.post(
    '/invitations/accept',
    asyncHandler(async (req, res) => {
      res.json(
        await core.acceptInvitation(res.locals.actor.userId, req.body, res.locals.requestId),
      );
    }),
  );
  router.get(
    '/weddings',
    asyncHandler(async (req, res) => {
      res.json(await core.listWeddings(res.locals.actor.userId, req.query));
    }),
  );
  router.post(
    '/weddings',
    asyncHandler(async (req, res) => {
      res
        .status(201)
        .json(await core.createWedding(res.locals.actor.userId, req.body, res.locals.requestId));
    }),
  );
  router.use('/weddings/:weddingId', requireWeddingRole(access));
  router.get(
    '/weddings/:weddingId',
    asyncHandler(async (req, res) => {
      res.json(await core.getWedding(String(req.params.weddingId), res.locals.actor.userId));
    }),
  );
  router.patch(
    '/weddings/:weddingId',
    requireWeddingRole(access, 'editor'),
    asyncHandler(async (req, res) => {
      res.json(
        await core.updateWedding(
          String(req.params.weddingId),
          res.locals.actor.userId,
          req.body,
          res.locals.requestId,
        ),
      );
    }),
  );
  router.delete(
    '/weddings/:weddingId',
    requireWeddingRole(access, 'owner'),
    asyncHandler(async (req, res) => {
      await core.deleteWedding(
        String(req.params.weddingId),
        res.locals.actor.userId,
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  for (const kind of ['events', 'guests', 'tasks', 'vendors'] as Collection[]) {
    const base = '/weddings/:weddingId/' + kind;
    router.get(
      base,
      asyncHandler(async (req, res) => {
        res.json(
          await core.list(kind, String(req.params.weddingId), res.locals.actor.userId, req.query),
        );
      }),
    );
    router.post(
      base,
      requireWeddingRole(access, 'editor'),
      asyncHandler(async (req, res) => {
        res
          .status(201)
          .json(
            await core.create(
              kind,
              String(req.params.weddingId),
              res.locals.actor.userId,
              req.body,
              res.locals.requestId,
            ),
          );
      }),
    );
    router.get(
      base + '/:id',
      asyncHandler(async (req, res) => {
        res.json(
          await core.get(
            kind,
            String(req.params.weddingId),
            res.locals.actor.userId,
            String(req.params.id),
          ),
        );
      }),
    );
    router.patch(
      base + '/:id',
      requireWeddingRole(access, 'editor'),
      asyncHandler(async (req, res) => {
        res.json(
          await core.update(
            kind,
            String(req.params.weddingId),
            res.locals.actor.userId,
            String(req.params.id),
            req.body,
            res.locals.requestId,
          ),
        );
      }),
    );
    router.delete(
      base + '/:id',
      requireWeddingRole(access, 'editor'),
      asyncHandler(async (req, res) => {
        await core.remove(
          kind,
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.id),
          res.locals.requestId,
        );
        res.status(204).end();
      }),
    );
  }
  router.get(
    '/weddings/:weddingId/events/:eventId/guests',
    asyncHandler(async (req, res) => {
      res.json(
        await core.eventGuests(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.eventId),
          req.query,
        ),
      );
    }),
  );
  router.put(
    '/weddings/:weddingId/events/:eventId/guests/:guestId',
    requireWeddingRole(access, 'editor'),
    asyncHandler(async (req, res) => {
      res.json(
        await core.assignGuest(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.eventId),
          String(req.params.guestId),
          req.body,
          res.locals.requestId,
        ),
      );
    }),
  );
  router.delete(
    '/weddings/:weddingId/events/:eventId/guests/:guestId',
    requireWeddingRole(access, 'editor'),
    asyncHandler(async (req, res) => {
      await core.unassignGuest(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.eventId),
        String(req.params.guestId),
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  router.get(
    '/weddings/:weddingId/members',
    asyncHandler(async (req, res) => {
      res.json(
        await core.members(String(req.params.weddingId), res.locals.actor.userId, req.query),
      );
    }),
  );
  router.get(
    '/weddings/:weddingId/invitations',
    requireWeddingRole(access, 'owner'),
    asyncHandler(async (req, res) => {
      res.json(
        await core.invitations(String(req.params.weddingId), res.locals.actor.userId, req.query),
      );
    }),
  );
  router.post(
    '/weddings/:weddingId/invitations',
    requireWeddingRole(access, 'owner'),
    asyncHandler(async (req, res) => {
      res
        .status(201)
        .json(
          await core.invite(
            String(req.params.weddingId),
            res.locals.actor.userId,
            req.body,
            res.locals.requestId,
          ),
        );
    }),
  );
  router.delete(
    '/weddings/:weddingId/invitations/:id',
    requireWeddingRole(access, 'owner'),
    asyncHandler(async (req, res) => {
      await core.revokeInvitation(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.id),
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  router.get(
    '/weddings/:weddingId/dashboard',
    asyncHandler(async (req, res) => {
      res.json(await core.dashboard(String(req.params.weddingId), res.locals.actor.userId));
    }),
  );
  return router;
}
