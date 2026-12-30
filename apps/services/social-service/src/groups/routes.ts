import { Router } from 'express';
import type { GroupsResponse } from '@social/contracts';
import { asyncRoute } from '../shared/error-boundary';
import type { GroupsStore } from './store';

/** `GET /connect/groups`: the open professional and topic groups. Anyone reads it. */
export function createGroupsRouter(deps: { store: GroupsStore }): Router {
  const router = Router();
  router.get(
    '/connect/groups',
    asyncRoute(async (_req, res) => {
      const body: GroupsResponse = { groups: await deps.store.listOpen() };
      return res.set('Cache-Control', 'public, max-age=60').status(200).json(body);
    }),
  );
  return router;
}
