import { Router } from 'express';
import type { Queryable } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import * as categories from './repository';

/** `GET /services/categories` is public. No route deletes a category, and none changes a slug. */
export function createCategoryRouter({ pool }: { pool: Queryable }): Router {
  const router = Router();

  router.get(
    '/services/categories',
    asyncRoute(async (_req, res) => {
      // Staff changes show within 5 minutes. Express adds the ETag and answers 304.
      res.set('Cache-Control', 'public, max-age=60');
      res.status(200).json({ categories: await categories.listPublic(pool) });
    }),
  );

  return router;
}
