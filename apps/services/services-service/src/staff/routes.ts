import { type Response, Router } from 'express';
import { decisionInputSchema, errorBody, licenseCheckInputSchema } from '@services/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { requireRole, ROLE, staffCallerOf } from '../shared/roles';
import {
  decide,
  type DecideResult,
  findForStaff,
  listSubmitted,
  recordLicenseCheck,
} from './repository';

const NOT_FOUND = errorBody('not_found', 'No such profile.');
const WRONG_STATE = errorBody('conflict', 'This profile is not in a state for this action.');
const OWN_PROFILE = errorBody('forbidden', 'Staff cannot decide on their own profile.');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function answer(res: Response, result: DecideResult): Response {
  switch (result.kind) {
    case 'not_found':
      return res.status(404).json(NOT_FOUND);
    case 'own_profile':
      return res.status(403).json(OWN_PROFILE);
    case 'wrong_state':
      return res.status(409).json(WRONG_STATE);
    default:
      return res.status(204).end();
  }
}

export interface StaffRouterDeps {
  pool: Database;
  introspection: IntrospectionClient;
}

/** Staff routes. `requireRole` allows Admin, SuperAdmin and Moderator (SuperAdmin counts as Admin). */
export function createStaffRouter({ pool, introspection }: StaffRouterDeps): Router {
  const router = Router();
  const staff = requireRole(introspection, ROLE.Admin, ROLE.Moderator);

  router.get(
    '/staff/profiles/submitted',
    staff,
    asyncRoute(async (req, res) => {
      const limit = Math.min(Math.max(Math.trunc(Number(req.query['limit'] ?? 50)) || 50, 1), 100);
      return res.status(200).json({ items: await listSubmitted(pool, limit) });
    }),
  );

  router.get(
    '/staff/profiles/:id',
    staff,
    asyncRoute(async (req, res) => {
      const id = req.params['id'] ?? '';
      const profile = UUID.test(id) ? await findForStaff(pool, id) : null;
      return profile ? res.status(200).json(profile) : res.status(404).json(NOT_FOUND);
    }),
  );

  router.post(
    '/staff/profiles/:id/decision',
    staff,
    asyncRoute(async (req, res) => {
      const id = req.params['id'] ?? '';
      const parsed = decisionInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json(errorBody('invalid_request', 'A decision needs a reason.'));
      }
      if (!UUID.test(id)) return res.status(404).json(NOT_FOUND);
      return answer(res, await decide(pool, id, staffCallerOf(res).accountId, parsed.data));
    }),
  );

  router.post(
    '/staff/profiles/:id/license-check',
    staff,
    asyncRoute(async (req, res) => {
      const id = req.params['id'] ?? '';
      const parsed = licenseCheckInputSchema.safeParse(req.body);
      const today = new Date().toISOString().slice(0, 10);
      if (!parsed.success || parsed.data.checkedOn > today) {
        return res.status(400).json(errorBody('invalid_request', 'The check is not valid.'));
      }
      if (!UUID.test(id)) return res.status(404).json(NOT_FOUND);
      return answer(
        res,
        await recordLicenseCheck(pool, id, staffCallerOf(res).accountId, parsed.data),
      );
    }),
  );

  return router;
}
