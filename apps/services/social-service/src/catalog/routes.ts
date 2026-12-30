import { Router } from 'express';
import {
  createGroupRequestSchema,
  createTopicRequestSchema,
  errorBody,
  INVALID_REQUEST_BODY,
  NOT_FOUND_BODY,
  type StaffGroup,
  type StaffTopic,
  topicSlugSchema,
  updateGroupRequestSchema,
  updateTopicRequestSchema,
} from '@social/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import { asyncRoute } from '../shared/error-boundary';
import { requireRole, ROLE, staffCallerOf } from '../shared/roles';
import { isValidGroupKey } from '../groups/group-key';
import type { CatalogResult, CatalogStore } from './store';

export interface CatalogDeps {
  store: CatalogStore;
  introspection: IntrospectionClient;
}

const DUPLICATE = errorBody('conflict', 'This key is already in use.');
const STALE = errorBody('conflict', 'Someone changed this first. Read it again and retry.');
const PLACE_LOCKED = errorBody(
  'invalid_request',
  'A city or neighborhood group changes only its open state.',
);

/** Staff routes to list, add, change and close groups and topics. No route deletes. */
export function createCatalogRouter(deps: CatalogDeps): Router {
  const router = Router();
  const staff = requireRole(deps.introspection, ROLE.Admin, ROLE.Moderator);

  const answer = <T extends StaffGroup | StaffTopic>(
    res: import('express').Response,
    result: CatalogResult<T>,
    created: boolean,
  ): import('express').Response => {
    if (result.kind === 'ok') return res.status(created ? 201 : 200).json(result.value);
    if (result.kind === 'not-found') return res.status(404).json(NOT_FOUND_BODY);
    if (result.kind === 'duplicate') return res.status(409).json(DUPLICATE);
    if (result.kind === 'stale') return res.status(409).json(STALE);
    return res.status(400).json(PLACE_LOCKED);
  };

  router.get(
    '/connect/staff/groups',
    staff,
    asyncRoute(async (_req, res) =>
      res.status(200).json({ groups: await deps.store.listGroups() }),
    ),
  );

  router.get(
    '/connect/staff/topics',
    staff,
    asyncRoute(async (_req, res) =>
      res.status(200).json({ topics: await deps.store.listTopics() }),
    ),
  );

  router.post(
    '/connect/staff/groups',
    staff,
    asyncRoute(async (req, res) => {
      const parsed = createGroupRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      return answer(
        res,
        await deps.store.createGroup(staffCallerOf(res).accountId, parsed.data),
        true,
      );
    }),
  );

  router.patch(
    '/connect/staff/groups/:groupKey',
    staff,
    asyncRoute(async (req, res) => {
      const groupKey = String(req.params['groupKey']);
      if (!isValidGroupKey(groupKey)) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = updateGroupRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      const result = await deps.store.updateGroup(
        staffCallerOf(res).accountId,
        groupKey,
        parsed.data,
      );
      return answer(res, result, false);
    }),
  );

  router.post(
    '/connect/staff/topics',
    staff,
    asyncRoute(async (req, res) => {
      const parsed = createTopicRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      return answer(
        res,
        await deps.store.createTopic(staffCallerOf(res).accountId, parsed.data),
        true,
      );
    }),
  );

  router.patch(
    '/connect/staff/topics/:slug',
    staff,
    asyncRoute(async (req, res) => {
      const slug = topicSlugSchema.safeParse(req.params['slug']);
      if (!slug.success) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = updateTopicRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      const result = await deps.store.updateTopic(
        staffCallerOf(res).accountId,
        slug.data,
        parsed.data,
      );
      return answer(res, result, false);
    }),
  );

  return router;
}
