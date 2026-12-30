import { Router } from 'express';
import { z } from 'zod';
import { credentialCheckBodySchema, errorBody, type StaffDecision } from '@services/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { requireRole, ROLE, staffCallerOf } from '../shared/roles';
import { INVALID, readDecision, sendProblem } from './decision';
import { checkCredential, decide, findForStaff, listPending } from './staff-repository';

const NOT_FOUND = errorBody('not_found', 'The provider does not exist.');
const OWN = errorBody('forbidden', 'Staff cannot decide on their own provider.');
const STALE = errorBody('conflict', 'Another change came first. Read the provider again.');
const id = z.uuid();

export interface StaffProviderRouterDeps {
  pool: Database;
  introspection: IntrospectionClient;
}

/** Staff review of providers. Admin, SuperAdmin and Moderator can use these routes. */
export function createStaffProviderRouter({
  pool,
  introspection,
}: StaffProviderRouterDeps): Router {
  const router = Router();
  const staff = requireRole(introspection, ROLE.Admin, ROLE.Moderator);
  const base = '/services/staff/providers';

  router.get(
    base,
    staff,
    asyncRoute(async (_req, res) => res.status(200).json({ providers: await listPending(pool) })),
  );

  router.get(
    `${base}/:id`,
    staff,
    asyncRoute(async (req, res) => {
      const parsed = id.safeParse(req.params.id);
      const provider = parsed.success ? await findForStaff(pool, parsed.data) : null;
      return provider ? res.status(200).json(provider) : res.status(404).json(NOT_FOUND);
    }),
  );

  const decision = (action: StaffDecision): void => {
    router.post(
      `${base}/:id/${action}`,
      staff,
      asyncRoute(async (req, res) => {
        const parsed = id.safeParse(req.params.id);
        if (!parsed.success) return res.status(404).json(NOT_FOUND);
        const body = readDecision(action, req.body);
        if (!body) return res.status(400).json(INVALID);
        const result = await decide(
          pool,
          staffCallerOf(res).accountId,
          parsed.data,
          action,
          body.updatedAt,
          body.reason,
        );
        if (result.kind === 'done') return res.status(200).json(result.provider);
        if (result.kind !== 'unchecked_licence') return sendProblem(res, result.kind);
        return res
          .status(409)
          .json(
            errorBody(
              'conflict',
              `Staff did not check a valid licence for: ${result.categories.join(', ')}.`,
            ),
          );
      }),
    );
  };
  decision('approve');
  decision('reject');
  decision('unpublish');

  router.post(
    `${base}/:id/credentials/:credentialId/check`,
    staff,
    asyncRoute(async (req, res) => {
      const ids = z.object({ id: z.uuid(), credentialId: z.uuid() }).safeParse(req.params);
      if (!ids.success) return res.status(404).json(NOT_FOUND);
      const body = credentialCheckBodySchema.safeParse(req.body);
      if (!body.success) return res.status(400).json(INVALID);
      const result = await checkCredential(
        pool,
        staffCallerOf(res).accountId,
        ids.data.id,
        ids.data.credentialId,
        body.data.updatedAt,
        body.data.result,
        body.data.register,
      );
      if (result.kind === 'done') return res.status(200).json(result.provider);
      if (result.kind === 'stale') return res.status(409).json(STALE);
      return result.kind === 'own_provider'
        ? res.status(403).json(OWN)
        : res.status(404).json(NOT_FOUND);
    }),
  );

  return router;
}
