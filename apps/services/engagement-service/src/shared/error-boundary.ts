import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { INTERNAL_ERROR_BODY, INVALID_REQUEST_BODY } from '@engagement/contracts';

/** Express 4 does not await a handler. Without this wrapper a rejection hangs the request. */
export function asyncRoute(
  handler: (req: Request, res: Response) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

/** The 4xx status of an http-errors error, for example malformed JSON from body-parser. */
function clientErrorStatus(error: unknown): number | null {
  const { status, statusCode } = (error ?? {}) as { status?: unknown; statusCode?: unknown };
  const value = status ?? statusCode;
  return typeof value === 'number' && value >= 400 && value < 500 ? value : null;
}

/** Register last. Express reads the four parameters to know that this is an error handler. */
export function errorBoundary(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(error);
    return;
  }
  const status = clientErrorStatus(error);
  if (status !== null) {
    res.status(status).json(INVALID_REQUEST_BODY);
    return;
  }
  console.error('Unhandled error:', error);
  res.status(500).json(INTERNAL_ERROR_BODY);
}
