import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { errorBody } from '@engagement/contracts';
import { eraseAccountFromConnect } from '../connect/erase-account';
import { eraseAccountFromServices } from '../services/erase-account';
import { ACCOUNT_ID_PATTERN } from '../shared/account-introspection';
import type { Queryable } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';

const MINIMUM_KEY_LENGTH = 32;
const BAD_KEY_BODY = errorBody('unauthenticated', 'A valid internal key is required.');
const BAD_ID_BODY = errorBody('invalid_request', 'accountId is not a UUID.');

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/** Constant time: both sides are hashed to one length first. */
function isKeyValid(presented: string | undefined, key: string | undefined): boolean {
  if (key === undefined || key.length < MINIMUM_KEY_LENGTH || !presented) return false;
  return timingSafeEqual(digest(presented), digest(key));
}

export interface AccountErasureDeps {
  pool: Queryable;
  /** Defaults to reading `ACCOUNT_SERVICE_INTERNAL_KEY` per request. */
  internalKey?: () => string | undefined;
}

/**
 * `DELETE /internal/account/:accountId/data`. account-service calls it after an account deletion
 * (#1090). In-cluster only: it is in no gateway route and not in `/openapi.json`. A repeat call
 * answers 200 with zero counts. An unusable key, such as the committed placeholder, gives 401.
 */
export function createAccountErasureRouter(deps: AccountErasureDeps): Router {
  const router = Router();
  const readKey = deps.internalKey ?? (() => process.env.ACCOUNT_SERVICE_INTERNAL_KEY);

  router.delete(
    '/internal/account/:accountId/data',
    asyncRoute(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!isKeyValid(req.get('X-Internal-Key'), readKey())) {
        return res.status(401).json(BAD_KEY_BODY);
      }
      const accountId = req.params['accountId'] ?? '';
      if (!ACCOUNT_ID_PATTERN.test(accountId)) {
        return res.status(400).json(BAD_ID_BODY);
      }
      const [services, connect] = await Promise.all([
        eraseAccountFromServices(deps.pool, accountId),
        eraseAccountFromConnect(deps.pool, accountId),
      ]);
      return res.status(200).json({ services, connect });
    }),
  );

  return router;
}
