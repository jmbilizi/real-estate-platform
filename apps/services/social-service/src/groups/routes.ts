import { Router } from 'express';
import {
  type GroupDetail,
  type GroupsResponse,
  NOT_FOUND_BODY,
  UNAVAILABLE_BODY,
} from '@social/contracts';
import type { PlaceDirectory } from '../places/property-places';
import type { TopicsStore } from '../topics/store';
import { asyncRoute } from '../shared/error-boundary';
import { isLocalKey, isValidGroupKey } from './group-key';
import type { GroupsStore } from './store';

interface Deps {
  store: GroupsStore;
  topics: TopicsStore;
  places: PlaceDirectory;
}

export function createGroupsRouter(deps: Deps): Router {
  const router = Router();

  /** The open professional and topic groups. Anyone reads it. */
  router.get(
    '/connect/groups',
    asyncRoute(async (_req, res) => {
      const body: GroupsResponse = { groups: await deps.store.listOpen() };
      return res.set('Cache-Control', 'public, max-age=60').status(200).json(body);
    }),
  );

  /** One group with its open topics. A closed group has none, because nobody can post there. A city or neighborhood nobody joined answers without a row. */
  router.get(
    '/connect/groups/:groupKey',
    asyncRoute(async (req, res) => {
      const groupKey = String(req.params['groupKey']);
      if (!isValidGroupKey(groupKey)) return res.status(404).json(NOT_FOUND_BODY);
      let group: Omit<GroupDetail, 'topics'>;
      const row = await deps.store.find(groupKey);
      if (row !== null) {
        group = row;
      } else if (isLocalKey(groupKey)) {
        const found = await deps.places.lookup(groupKey);
        if (found.kind === 'unavailable') {
          return res.set('Retry-After', '2').status(503).json(UNAVAILABLE_BODY);
        }
        if (found.kind === 'unknown') return res.status(404).json(NOT_FOUND_BODY);
        group = { groupKey, kind: found.placeKind, name: found.label, summary: '', open: true };
      } else {
        return res.status(404).json(NOT_FOUND_BODY);
      }
      const body: GroupDetail = {
        ...group,
        topics: group.open ? await deps.topics.list(group.kind) : [],
      };
      return res.set('Cache-Control', 'public, max-age=60').status(200).json(body);
    }),
  );
  return router;
}
