import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import type { Logger } from 'pino';
import { safeErrorCode } from './logger.js';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _req, res, _next) => {
    void _req;
    void _next;
    const requestId = String(res.locals.requestId);
    logger.error({
      event: 'request_failed',
      requestId,
      code: error instanceof ApiError ? error.code : safeErrorCode(error),
    });
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (error instanceof ApiError) {
      res
        .status(error.status)
        .json({ error: { code: error.code, message: error.message, requestId } });
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Check the submitted fields',
          requestId,
          fields: error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
        },
      });
      return;
    }
    const type =
      typeof error === 'object' && error !== null && 'type' in error ? error.type : undefined;
    if (type === 'entity.parse.failed' || type === 'entity.too.large') {
      res.status(type === 'entity.too.large' ? 413 : 400).json({
        error: {
          code: type === 'entity.too.large' ? 'BODY_TOO_LARGE' : 'INVALID_JSON',
          message: 'Invalid request body',
          requestId,
        },
      });
      return;
    }
    const code = safeErrorCode(error);
    if (['23505', '23503', '23514', '22P02'].includes(code)) {
      res.status(code === '23505' ? 409 : 400).json({
        error: {
          code: code === '23505' ? 'CONFLICT' : 'INVALID_VALUE',
          message:
            code === '23505'
              ? 'The record already exists'
              : 'The submitted value or reference is invalid',
          requestId,
        },
      });
      return;
    }
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed', requestId },
    });
  };
}
