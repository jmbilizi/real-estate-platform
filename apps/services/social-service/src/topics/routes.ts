import { Router } from 'express';
import { INVALID_REQUEST_BODY, topicsQuerySchema, type TopicsResponse } from '@social/contracts';
import { asyncRoute } from '../shared/error-boundary';
import type { TopicsStore } from './store';

/** `GET /connect/topics?kind=`: the open topics. Anyone reads it. */
export function createTopicsRouter(deps: { store: TopicsStore }): Router {
  const router = Router();
  router.get(
    '/connect/topics',
    asyncRoute(async (req, res) => {
      const parsed = topicsQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      const body: TopicsResponse = { topics: await deps.store.list(parsed.data.kind) };
      return res.set('Cache-Control', 'public, max-age=60').status(200).json(body);
    }),
  );
  return router;
}
