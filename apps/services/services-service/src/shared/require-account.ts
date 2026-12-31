import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { SIGN_IN_REQUIRED_BODY, UNAVAILABLE_BODY } from '@services/contracts';
import { credentialsOf, type IntrospectionClient } from './account-introspection';

/** Allows any signed-in account. 401: no valid credential. 503: account-service did not answer. */
export function requireAccount(introspection: IntrospectionClient): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.set('Cache-Control', 'private, no-store');
    introspection
      .introspect(credentialsOf(req))
      .then((outcome) => {
        if (outcome.kind === 'unavailable') {
          res.set('Retry-After', '2').status(503).json(UNAVAILABLE_BODY);
        } else if (outcome.kind === 'signed-out') {
          res.status(401).json(SIGN_IN_REQUIRED_BODY);
        } else {
          (res.locals as { accountId?: string }).accountId = outcome.accountId;
          next();
        }
      })
      .catch(next);
  };
}

export function accountIdOf(res: Response): string {
  const id = (res.locals as { accountId?: string }).accountId;
  if (id === undefined) throw new Error('requireAccount did not run before this handler.');
  return id;
}
