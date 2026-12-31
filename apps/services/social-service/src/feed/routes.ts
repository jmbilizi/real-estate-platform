import { Router } from 'express';
import { INVALID_REQUEST_BODY, NOT_FOUND_BODY } from '@social/contracts';
import { isValidGroupKey } from '../groups/group-key';
import { decodeCursor } from '../posts/store';
import { callerOf, requireAccount } from '../shared/caller';
import type { IntrospectionClient } from '../shared/account-introspection';
import { asyncRoute } from '../shared/error-boundary';
import type { HomeFeedStore } from './store';

export interface HomeFeedDeps {
  store: HomeFeedStore;
  introspection: IntrospectionClient;
}

const LIMIT_DEFAULT = 20;
const LIMIT_MAX = 50;

/** `GET /connect/feed`: the posts of the groups that the caller joined. No ranking. */
export function createHomeFeedRouter(deps: HomeFeedDeps): Router {
  const router = Router();

  router.get(
    '/connect/feed',
    requireAccount(deps.introspection),
    asyncRoute(async (req, res) => {
      const { group, cursor, limit, ...rest } = req.query;
      const asked = Number(limit ?? LIMIT_DEFAULT);
      const decoded = typeof cursor === 'string' ? decodeCursor(cursor) : null;
      if (
        Object.keys(rest).length > 0 ||
        (group !== undefined && typeof group !== 'string') ||
        (cursor !== undefined && decoded === null) ||
        !Number.isInteger(asked) ||
        asked < 1
      ) {
        return res.status(400).json(INVALID_REQUEST_BODY);
      }
      const { accountId } = callerOf(res);
      // An unknown group and a group that the caller did not join give the same answer.
      if (typeof group === 'string') {
        if (!isValidGroupKey(group) || !(await deps.store.joined(accountId, group))) {
          return res.status(404).json(NOT_FOUND_BODY);
        }
      }
      return res
        .status(200)
        .json(
          await deps.store.feed(
            accountId,
            typeof group === 'string' ? group : null,
            decoded,
            Math.min(asked, LIMIT_MAX),
          ),
        );
    }),
  );

  return router;
}
