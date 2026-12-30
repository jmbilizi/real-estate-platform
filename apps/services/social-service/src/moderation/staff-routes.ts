import { Router } from 'express';
import {
  decisionRequestSchema,
  errorBody,
  INVALID_REQUEST_BODY,
  NOT_FOUND_BODY,
  type QueueResponse,
} from '@social/contracts';
import { ACCOUNT_ID_PATTERN } from '../shared/account-id';
import type { IntrospectionClient } from '../shared/account-introspection';
import { asyncRoute } from '../shared/error-boundary';
import { requireRole, ROLE, staffCallerOf } from '../shared/roles';
import type { DecisionsStore } from './decisions';

export interface StaffDeps {
  decisions: DecisionsStore;
  introspection: IntrospectionClient;
}

const QUEUE_LIMIT_DEFAULT = 20;
const QUEUE_LIMIT_MAX = 50;

const OWN_CONTENT = errorBody('forbidden', 'Staff cannot decide on their own content.');
const OWN_REPORT = errorBody('forbidden', 'Staff cannot decide on a report that they made.');

/** Routes for staff: the queue of content under review, and the decision on one item. */
export function createStaffRouter(deps: StaffDeps): Router {
  const router = Router();
  const staff = requireRole(deps.introspection, ROLE.Admin, ROLE.Moderator);

  router.get(
    '/connect/moderation/queue',
    staff,
    asyncRoute(async (req, res) => {
      const asked = Number(req.query['limit']);
      const offset = Number(req.query['offset']);
      const limit =
        Number.isInteger(asked) && asked > 0
          ? Math.min(asked, QUEUE_LIMIT_MAX)
          : QUEUE_LIMIT_DEFAULT;
      const page: QueueResponse = await deps.decisions.queue(
        limit,
        Number.isInteger(offset) && offset > 0 ? offset : 0,
      );
      return res.status(200).json(page);
    }),
  );

  router.post(
    '/connect/moderation/:kind/:id/decision',
    staff,
    asyncRoute(async (req, res) => {
      const kind = req.params['kind'];
      const id = req.params['id'] ?? '';
      if ((kind !== 'post' && kind !== 'reply') || !ACCOUNT_ID_PATTERN.test(id)) {
        return res.status(404).json(NOT_FOUND_BODY);
      }
      const parsed = decisionRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      const result = await deps.decisions.decide(
        staffCallerOf(res).accountId,
        kind,
        id,
        parsed.data,
      );
      if (result.kind === 'not-found') return res.status(404).json(NOT_FOUND_BODY);
      if (result.kind === 'own-content') return res.status(403).json(OWN_CONTENT);
      if (result.kind === 'own-report') return res.status(403).json(OWN_REPORT);
      return res.status(200).json(result.decision);
    }),
  );

  return router;
}
