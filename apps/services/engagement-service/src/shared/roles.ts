import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { FORBIDDEN_BODY, SIGN_IN_REQUIRED_BODY, UNAVAILABLE_BODY } from '@engagement/contracts';
import { credentialsOf, type IntrospectionClient } from './account-introspection';

/** Role names, as account-service spells them (`Models/Roles.cs`). */
export const ROLE = {
  SuperAdmin: 'SuperAdmin',
  Admin: 'Admin',
  Moderator: 'Moderator',
  Support: 'Support',
  Developer: 'Developer',
  Agent: 'Agent',
  User: 'User',
} as const;

export type RoleName = (typeof ROLE)[keyof typeof ROLE];

export interface StaffCaller {
  accountId: string;
  roles: readonly string[];
}

/** `SuperAdmin` counts as `Admin`. */
export function hasAnyRole(held: readonly string[], allowed: readonly string[]): boolean {
  const effective = new Set(held);
  if (effective.has(ROLE.SuperAdmin)) effective.add(ROLE.Admin);
  return allowed.some((role) => effective.has(role));
}

/** The caller that a passed `requireRole` stored. Throws if the guard did not run. */
export function staffCallerOf(res: Response): StaffCaller {
  const caller = (res.locals as { staff?: StaffCaller }).staff;
  if (caller === undefined) throw new Error('requireRole did not run before this handler.');
  return caller;
}

/**
 * Allows a caller that holds ANY of `allowed` (accounts are multi-role, PRD §11.2).
 * 401: no valid credential. 403: no allowed role. 503: account-service did not answer.
 */
export function requireRole(
  introspection: IntrospectionClient,
  ...allowed: readonly RoleName[]
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.set('Cache-Control', 'private, no-store');
    introspection
      .introspect(credentialsOf(req))
      .then((outcome) => {
        if (outcome.kind === 'unavailable') {
          res.set('Retry-After', '2').status(503).json(UNAVAILABLE_BODY);
        } else if (outcome.kind === 'signed-out') {
          res.status(401).json(SIGN_IN_REQUIRED_BODY);
        } else if (!hasAnyRole(outcome.roles, allowed)) {
          res.status(403).json(FORBIDDEN_BODY);
        } else {
          const staff: StaffCaller = { accountId: outcome.accountId, roles: outcome.roles };
          (res.locals as { staff?: StaffCaller }).staff = staff;
          next();
        }
      })
      .catch(next);
  };
}
