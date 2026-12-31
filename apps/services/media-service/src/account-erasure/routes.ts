import { Router } from 'express';
import { errorBody } from '@media/contracts';
import { ACCOUNT_ID_PATTERN } from '../shared/account-id';
import type { Queryable } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { requireInternalKey } from '../shared/internal-key';
import { eraseAccount } from './erase-account';

const BAD_ID_BODY = errorBody('invalid_request', 'accountId is not a UUID.');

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
    requireInternalKey(readKey),
    asyncRoute(async (req, res) => {
      const accountId = req.params['accountId'] ?? '';
      if (!ACCOUNT_ID_PATTERN.test(accountId)) {
        return res.status(400).json(BAD_ID_BODY);
      }
      return res.status(200).json({ media: await eraseAccount(deps.pool, accountId) });
    }),
  );

  return router;
}
