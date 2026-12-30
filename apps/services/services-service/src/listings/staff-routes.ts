import { Router } from 'express';
import { z } from 'zod';
import { errorBody, type StaffDecision } from '@services/contracts';
import { INVALID, NOT_FOUND, readDecision, sendProblem } from '../providers/decision';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { requireRole, ROLE, staffCallerOf } from '../shared/roles';
import { decideListing, findListingForStaff, listPendingListings } from './staff-repository';

const id = z.uuid();

export interface StaffListingRouterDeps {
  pool: Database;
  introspection: IntrospectionClient;
}

/** Staff review of services. Admin, SuperAdmin and Moderator can use these routes. */
export function createStaffListingRouter({ pool, introspection }: StaffListingRouterDeps): Router {
  const router = Router();
  const staff = requireRole(introspection, ROLE.Admin, ROLE.Moderator);
  const base = '/services/staff/listings';

  router.get(
    base,
    staff,
    asyncRoute(async (_req, res) =>
      res.status(200).json({ listings: await listPendingListings(pool) }),
    ),
  );

  router.get(
    `${base}/:id`,
    staff,
    asyncRoute(async (req, res) => {
      const key = id.safeParse(req.params.id);
      const listing = key.success ? await findListingForStaff(pool, key.data) : null;
      return listing ? res.status(200).json(listing) : res.status(404).json(NOT_FOUND);
    }),
  );

  const decision = (action: StaffDecision): void => {
    router.post(
      `${base}/:id/${action}`,
      staff,
      asyncRoute(async (req, res) => {
        const key = id.safeParse(req.params.id);
        if (!key.success) return res.status(404).json(NOT_FOUND);
        const body = readDecision(action, req.body);
        if (!body) return res.status(400).json(INVALID);
        const result = await decideListing(
          pool,
          staffCallerOf(res).accountId,
          key.data,
          action,
          body.updatedAt,
          body.reason,
        );
        switch (result.kind) {
          case 'done':
            return res.status(200).json(result.listing);
          case 'provider_not_approved':
            return res.status(409).json(errorBody('conflict', 'The provider is not approved.'));
          case 'category_not_approved':
            return res
              .status(409)
              .json(
                errorBody('conflict', 'The category is not in the approved copy of the provider.'),
              );
          case 'unchecked_licence':
            return res
              .status(409)
              .json(
                errorBody(
                  'conflict',
                  `Staff did not check a valid licence for: ${result.category}.`,
                ),
              );
          default:
            return sendProblem(res, result.kind);
        }
      }),
    );
  };
  decision('approve');
  decision('reject');
  decision('unpublish');

  return router;
}
