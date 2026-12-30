import { Router } from 'express';
import {
  idSchema,
  LEAD_MESSAGE_RATE_LIMITED_BODY,
  LEAD_NOT_FOUND_BODY,
  LEAD_THREAD_CLOSED_BODY,
  leadMessageRequestSchema,
  REQUESTS_UNAVAILABLE_BODY,
  SIGN_IN_REQUIRED_BODY,
} from '@cribstop/property-contracts';
import { authenticate, PRIVATE_CACHE_CONTROL } from '../saved/identity';
import { asyncRoute, describeIssues, invalidRequest } from '../staff/route-helpers';
import type { IntrospectionClient } from './account-introspection';
import type { TransactionalPool } from './lead-status-write';
import { endConversation, readThread, sendMessage } from './lead-messages-store';
import type { Queryable } from './write';

export interface BuyerMessagesRouterDeps {
  pool: Queryable & TransactionalPool;
  introspection: IntrospectionClient;
}

/**
 * The buyer side of the messages on a request (#1091). The credential is the only source of the
 * account. A request of another account answers 404, the same as an unknown id. Every response is
 * `private, no-store`. No log line, URL or event carries a text.
 */
export function createBuyerMessagesRouter(deps: BuyerMessagesRouterDeps): Router {
  const router = Router();

  /** The account id, or `null` after the route answered 401 or 503. */
  const accountOf = async (
    req: Parameters<typeof authenticate>[1],
    res: import('express').Response,
  ): Promise<string | null> => {
    res.set('Cache-Control', PRIVATE_CACHE_CONTROL);
    const caller = await authenticate(deps.introspection, req);
    if (caller.kind === 'unavailable') {
      res.set('Retry-After', '2').status(503).json(REQUESTS_UNAVAILABLE_BODY);
      return null;
    }
    if (caller.kind !== 'account') {
      res.status(401).json(SIGN_IN_REQUIRED_BODY);
      return null;
    }
    return caller.accountId;
  };

  router.get(
    '/requests/:id/messages',
    asyncRoute(async (req, res) => {
      const accountId = await accountOf(req, res);
      if (accountId === null) return;
      const id = idSchema.safeParse(req.params.id);
      const thread = id.success
        ? await readThread(deps.pool, { side: 'buyer', accountId }, id.data)
        : null;
      if (thread === null) {
        res.status(404).json(LEAD_NOT_FOUND_BODY);
        return;
      }
      res.status(200).json(thread);
    }),
  );

  router.post(
    '/requests/:id/messages',
    asyncRoute(async (req, res) => {
      const accountId = await accountOf(req, res);
      if (accountId === null) return;
      const id = idSchema.safeParse(req.params.id);
      const body = leadMessageRequestSchema.safeParse(req.body);
      if (!body.success) {
        res.status(400).json(invalidRequest(describeIssues(body.error.issues)));
        return;
      }
      const result = id.success
        ? await sendMessage(
            deps.pool,
            { side: 'buyer', accountId },
            accountId,
            id.data,
            body.data.body,
          )
        : ({ ok: false, reason: 'not_found' } as const);
      if (result.ok) {
        res.status(201).json(result.message);
      } else if (result.reason === 'not_found') {
        res.status(404).json(LEAD_NOT_FOUND_BODY);
      } else if (result.reason === 'rate_limited') {
        res.set('Retry-After', '60').status(429).json(LEAD_MESSAGE_RATE_LIMITED_BODY);
      } else {
        res.status(409).json(LEAD_THREAD_CLOSED_BODY);
      }
    }),
  );

  router.post(
    '/requests/:id/messages/end',
    asyncRoute(async (req, res) => {
      const accountId = await accountOf(req, res);
      if (accountId === null) return;
      const id = idSchema.safeParse(req.params.id);
      const result = id.success
        ? await endConversation(deps.pool, accountId, id.data)
        : 'not_found';
      if (result === 'not_found') {
        res.status(404).json(LEAD_NOT_FOUND_BODY);
      } else if (result === 'closed') {
        res.status(409).json(LEAD_THREAD_CLOSED_BODY);
      } else {
        res.status(204).end();
      }
    }),
  );

  return router;
}
