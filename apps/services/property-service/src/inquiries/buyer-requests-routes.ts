import { Router } from 'express';
import {
  type BuyerRequestsEnvelope,
  buyerRequestsRequestSchema,
  REQUESTS_UNAVAILABLE_BODY,
  SIGN_IN_REQUIRED_BODY,
} from '@cribstop/property-contracts';
import type { ReadClient } from '../listings/repository';
import { authenticate, PRIVATE_CACHE_CONTROL } from '../saved/identity';
import { asyncRoute, describeIssues, invalidRequest } from '../staff/route-helpers';
import type { ContactsClient } from './account-contacts';
import type { IntrospectionClient } from './account-introspection';
import { countBuyerRequests, listBuyerRequests } from './buyer-requests-store';

export interface BuyerRequestsRouterDeps {
  pool: ReadClient;
  introspection: IntrospectionClient;
  /** The agent's email comes from the agent's account. */
  contacts: ContactsClient;
}

/**
 * `GET /requests` (#1077): the requests of the calling account. The credential is the only source
 * of the account. There is no route by id, so an id of another account cannot be probed. Every
 * response is `private, no-store`.
 */
export function createBuyerRequestsRouter(deps: BuyerRequestsRouterDeps): Router {
  const router = Router();

  router.get(
    '/requests',
    asyncRoute(async (req, res) => {
      res.set('Cache-Control', PRIVATE_CACHE_CONTROL);
      const caller = await authenticate(deps.introspection, req);
      if (caller.kind === 'unavailable') {
        res.set('Retry-After', '2').status(503).json(REQUESTS_UNAVAILABLE_BODY);
        return;
      }
      if (caller.kind !== 'account') {
        res.status(401).json(SIGN_IN_REQUIRED_BODY);
        return;
      }
      const parsed = buyerRequestsRequestSchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json(invalidRequest(describeIssues(parsed.error.issues)));
        return;
      }
      const { page, pageSize } = parsed.data;
      const [total, results] = await Promise.all([
        countBuyerRequests(deps.pool, caller.accountId),
        listBuyerRequests(
          deps.pool,
          deps.contacts,
          caller.accountId,
          pageSize,
          (page - 1) * pageSize,
        ),
      ]);
      const body: BuyerRequestsEnvelope = {
        results,
        total,
        page,
        pageSize,
        pageCount: Math.ceil(total / pageSize),
      };
      res.status(200).json(body);
    }),
  );

  return router;
}
