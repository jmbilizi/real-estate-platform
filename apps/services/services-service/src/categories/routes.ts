import { type Response, Router } from 'express';
import {
  CONFLICT_BODY,
  createCategoryBodySchema,
  INVALID_REQUEST_BODY,
  NOT_FOUND_BODY,
  STALE_VERSION_BODY,
  updateCategoryBodySchema,
} from '@services/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Queryable } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { requireRole, ROLE, staffCallerOf } from '../shared/roles';
import * as categories from './repository';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CategoryRouterDeps {
  pool: Queryable;
  introspection: IntrospectionClient;
}

/** A conflict that the caller can read, and a bad value that the database refused. */
function databaseRefusal(error: unknown, res: Response): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code === '23505') res.status(409).json(CONFLICT_BODY);
  // check_violation (the parent rule) and foreign_key_violation (an unknown parent).
  else if (code === '23514' || code === '23503') res.status(400).json(INVALID_REQUEST_BODY);
  else return false;
  return true;
}

/**
 * `GET /services/categories` is public. The routes under `/services/staff/` need the role
 * `Admin`. No route deletes a category, and none changes a slug.
 */
export function createCategoryRouter({ pool, introspection }: CategoryRouterDeps): Router {
  const router = Router();
  const staff = requireRole(introspection, ROLE.Admin);

  router.get(
    '/services/categories',
    asyncRoute(async (_req, res) => {
      // Staff changes show within 5 minutes. Express adds the ETag and answers 304.
      res.set('Cache-Control', 'public, max-age=60');
      res.status(200).json({ categories: await categories.listPublic(pool) });
    }),
  );

  router.get(
    '/services/staff/categories',
    staff,
    asyncRoute(async (_req, res) => {
      res.status(200).json({ categories: await categories.listStaff(pool) });
    }),
  );

  router.post(
    '/services/staff/categories',
    staff,
    asyncRoute(async (req, res) => {
      const body = createCategoryBodySchema.safeParse(req.body);
      if (!body.success) return res.status(400).json(INVALID_REQUEST_BODY);
      try {
        const created = await categories.createCategory(
          pool,
          staffCallerOf(res).accountId,
          body.data,
        );
        return res.status(201).json(created);
      } catch (error) {
        if (databaseRefusal(error, res)) return res;
        throw error;
      }
    }),
  );

  router.patch(
    '/services/staff/categories/:id',
    staff,
    asyncRoute(async (req, res) => {
      const body = updateCategoryBodySchema.safeParse(req.body);
      const id = req.params['id'] ?? '';
      if (!body.success || !UUID_PATTERN.test(id) || Object.keys(body.data).length < 2) {
        return res.status(400).json(INVALID_REQUEST_BODY);
      }
      try {
        const outcome = await categories.updateCategory(
          pool,
          staffCallerOf(res).accountId,
          id,
          body.data,
        );
        if (outcome.kind === 'updated') return res.status(200).json(outcome.category);
        if (outcome.kind === 'conflict') {
          return res.status(409).json(STALE_VERSION_BODY);
        }
        return res.status(404).json(NOT_FOUND_BODY);
      } catch (error) {
        if (databaseRefusal(error, res)) return res;
        throw error;
      }
    }),
  );

  return router;
}
