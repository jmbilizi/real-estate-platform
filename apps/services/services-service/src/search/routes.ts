import { Router } from 'express';
import { z } from 'zod';
import { errorBody, INVALID_REQUEST_BODY, searchQuerySchema } from '@services/contracts';
import type { Queryable } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { readService } from './read';
import { decodeCursor, searchServices } from './repository';

const NO_SERVICE = errorBody('not_found', 'The service does not exist.');
const NO_CATEGORY = errorBody('not_found', 'The category does not exist.');

export interface SearchRouterDeps {
  pool: Queryable;
}

/** Public routes. They read the approved copies only, and they return no account data. */
export function createSearchRouter({ pool }: SearchRouterDeps): Router {
  const router = Router();

  router.get(
    '/services/search',
    asyncRoute(async (req, res) => {
      const parsed = searchQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      const cursor = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : null;
      if (parsed.data.cursor && !cursor) return res.status(400).json(INVALID_REQUEST_BODY);
      const today = new Date().toISOString().slice(0, 10);
      const page = await searchServices(pool, parsed.data, cursor, today);
      // A hidden service must leave at once, so a cache must ask the server again.
      res.set('Cache-Control', 'no-cache');
      return page ? res.status(200).json(page) : res.status(404).json(NO_CATEGORY);
    }),
  );

  router.get(
    '/services/listings/:id',
    asyncRoute(async (req, res) => {
      const id = z.uuid().safeParse(req.params.id);
      res.set('Cache-Control', 'no-cache');
      const service = id.success ? await readService(pool, id.data) : null;
      return service ? res.status(200).json(service) : res.status(404).json(NO_SERVICE);
    }),
  );

  return router;
}
