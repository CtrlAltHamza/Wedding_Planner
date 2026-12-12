import express, { Router } from 'express';
import { requireAuth } from './auth.js';
import { requireWeddingRole } from './authorization.js';
import { asyncHandler } from './errors.js';
import type { AuthService } from './services/auth.js';
import type { AuthorizationService } from './services/authorization.js';
import type { ExpenseService } from './services/expenses.js';

export function expenseRouter(
  auth: AuthService,
  access: AuthorizationService,
  service: ExpenseService,
) {
  const router = Router();
  for (const path of [
    '/:weddingId/expenses',
    '/:weddingId/budgets',
    '/:weddingId/financial-summary',
  ])
    router.use(path, requireAuth(auth), requireWeddingRole(access));
  const edit = requireWeddingRole(access, 'editor');
  router.get(
    '/:weddingId/expenses/export.csv',
    asyncHandler(async (req, res) => {
      res
        .attachment('expenses.csv')
        .type('text/csv')
        .send(await service.exportCsv(String(req.params.weddingId), res.locals.actor.userId));
    }),
  );
  router.post(
    '/:weddingId/expenses/import.csv',
    edit,
    express.raw({ type: 'text/csv', limit: '256kb' }),
    asyncHandler(async (req, res) => {
      res
        .status(201)
        .json(
          await service.importCsv(
            String(req.params.weddingId),
            res.locals.actor.userId,
            req.body,
            res.locals.requestId,
          ),
        );
    }),
  );
  router.get(
    '/:weddingId/expenses',
    asyncHandler(async (req, res) => {
      res.json(
        await service.list(String(req.params.weddingId), res.locals.actor.userId, req.query),
      );
    }),
  );
  router.post(
    '/:weddingId/expenses',
    edit,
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
  router.get(
    '/:weddingId/expenses/:id',
    asyncHandler(async (req, res) => {
      res.json(
        await service.get(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.id),
        ),
      );
    }),
  );
  router.patch(
    '/:weddingId/expenses/:id',
    edit,
    asyncHandler(async (req, res) => {
      res.json(
        await service.update(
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
    '/:weddingId/expenses/:id',
    edit,
    asyncHandler(async (req, res) => {
      await service.remove(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.id),
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  router.get(
    '/:weddingId/expenses/:id/payments',
    asyncHandler(async (req, res) => {
      res.json(
        await service.payments(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.id),
          req.query,
        ),
      );
    }),
  );
  router.post(
    '/:weddingId/expenses/:id/payments',
    edit,
    asyncHandler(async (req, res) => {
      res
        .status(201)
        .json(
          await service.pay(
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
    '/:weddingId/expenses/:id/payments/:paymentId',
    edit,
    asyncHandler(async (req, res) => {
      await service.removePayment(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.id),
        String(req.params.paymentId),
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  router.get(
    '/:weddingId/budgets',
    asyncHandler(async (req, res) => {
      res.json(await service.budgets(String(req.params.weddingId), res.locals.actor.userId));
    }),
  );
  router.put(
    '/:weddingId/budgets/:category',
    edit,
    asyncHandler(async (req, res) => {
      res.json(
        await service.setBudget(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.category),
          req.body,
          res.locals.requestId,
        ),
      );
    }),
  );
  router.get(
    '/:weddingId/financial-summary',
    asyncHandler(async (req, res) => {
      res.json(await service.aggregate(String(req.params.weddingId), res.locals.actor.userId));
    }),
  );
  router.get(
    '/:weddingId/expenses/:id/receipts',
    asyncHandler(async (req, res) => {
      res.json(
        await service.receipts(
          String(req.params.weddingId),
          res.locals.actor.userId,
          String(req.params.id),
          req.query,
        ),
      );
    }),
  );
  router.post(
    '/:weddingId/expenses/:id/receipts',
    edit,
    express.raw({ type: ['image/png', 'image/jpeg', 'application/pdf'], limit: '5mb' }),
    asyncHandler(async (req, res) => {
      res
        .status(201)
        .json(
          await service.uploadReceipt(
            String(req.params.weddingId),
            res.locals.actor.userId,
            String(req.params.id),
            { filename: req.get('X-Filename'), mediaType: req.get('Content-Type') },
            req.body,
            res.locals.requestId,
          ),
        );
    }),
  );
  router.get(
    '/:weddingId/expenses/:id/receipts/:receiptId',
    asyncHandler(async (req, res) => {
      const file = await service.downloadReceipt(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.id),
        String(req.params.receiptId),
      );
      res
        .attachment(file.filename)
        .type('application/octet-stream')
        .set('Content-Security-Policy', "sandbox; default-src 'none'")
        .send(file.data);
    }),
  );
  router.delete(
    '/:weddingId/expenses/:id/receipts/:receiptId',
    edit,
    asyncHandler(async (req, res) => {
      await service.removeReceipt(
        String(req.params.weddingId),
        res.locals.actor.userId,
        String(req.params.id),
        String(req.params.receiptId),
        res.locals.requestId,
      );
      res.status(204).end();
    }),
  );
  router.put(
    '/:weddingId/budgets',
    edit,
    asyncHandler(async (req, res) => {
      res.json(
        await service.setBudgets(
          String(req.params.weddingId),
          res.locals.actor.userId,
          req.body,
          res.locals.requestId,
        ),
      );
    }),
  );
  return router;
}
