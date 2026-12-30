import { Router } from 'express';
import { z } from 'zod';
import {
  approveBodySchema,
  credentialCheckBodySchema,
  decisionReasonSchema,
  errorBody,
  type StaffDecision,
} from '@services/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { requireRole, ROLE, staffCallerOf } from '../shared/roles';
import { checkCredential, decide, findForStaff, listPending } from './staff-repository';

const NOT_FOUND = errorBody('not_found', 'The provider does not exist.');
const OWN = errorBody('forbidden', 'Staff cannot decide on their own provider.');
const WRONG_STATUS = errorBody('conflict', 'The provider is not in a status for this decision.');
const STALE = errorBody('conflict', 'Another change came first. Read the provider again.');
const INVALID = errorBody('invalid_request', 'The request is not valid.');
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
        const body =
          action === 'approve'
            ? approveBodySchema.safeParse(req.body)
            : decisionReasonSchema.safeParse(req.body);
        if (!body.success) return res.status(400).json(INVALID);
        const { updatedAt, reason } = body.data as { updatedAt: string; reason?: string };
        const result = await decide(
          pool,
          staffCallerOf(res).accountId,
          parsed.data,
          action,
          updatedAt,
          reason,
        );
        switch (result.kind) {
          case 'done':
            return res.status(200).json(result.provider);
          case 'not_found':
            return res.status(404).json(NOT_FOUND);
          case 'own_provider':
            return res.status(403).json(OWN);
          case 'stale':
            return res.status(409).json(STALE);
          case 'wrong_status':
            return res.status(409).json(WRONG_STATUS);
          case 'unchecked_licence':
            return res
              .status(409)
              .json(
                errorBody(
                  'conflict',
                  `Staff did not check a valid licence for: ${result.categories.join(', ')}.`,
                ),
              );
        }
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
