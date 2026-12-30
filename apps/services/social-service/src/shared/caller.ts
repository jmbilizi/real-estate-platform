import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { SIGN_IN_REQUIRED_BODY, UNAVAILABLE_BODY } from '@social/contracts';
import { credentialsOf, type IntrospectionClient } from './account-introspection';

export interface Caller {
  accountId: string;
  roles: readonly string[];
  emailConfirmed: boolean;
}

/** The caller that a passed `requireAccount` stored. Throws if the guard did not run. */
export function callerOf(res: Response): Caller {
  const caller = (res.locals as { caller?: Caller }).caller;
  if (caller === undefined) throw new Error('requireAccount did not run before this handler.');
  return caller;
}

/** 401: no valid credential. 503: account-service did not answer, which is not a sign-out. */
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
          const caller: Caller = {
            accountId: outcome.accountId,
            roles: outcome.roles,
            emailConfirmed: outcome.emailConfirmed === true,
          };
          (res.locals as { caller?: Caller }).caller = caller;
          next();
        }
      })
      .catch(next);
  };
}
