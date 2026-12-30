import { Router } from 'express';
import { errorBody, NOT_FOUND_BODY, publicListQuerySchema } from '@services/contracts';
import type { Queryable } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { decodeCursor, findPublic, listPublic } from './repository';

const BAD_QUERY = errorBody('invalid_request', 'Use category, place, limit and cursor.');
const BAD_CURSOR = errorBody('invalid_request', 'The cursor is not valid.');

/** Public reads. They need no sign-in and return no account id, email or phone. */
export function createPublicRouter(deps: { pool: Queryable; today?: () => string }): Router {
  const router = Router();
  const today = deps.today ?? ((): string => new Date().toISOString().slice(0, 10));

  router.get(
    '/public/professionals',
    asyncRoute(async (req, res) => {
      const parsed = publicListQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json(BAD_QUERY);
      const { cursor, ...query } = parsed.data;
      const after = cursor === undefined ? null : decodeCursor(cursor);
      if (cursor !== undefined && after === null) return res.status(400).json(BAD_CURSOR);
      const list = await listPublic(deps.pool, query, { date: after?.date ?? today(), after });
      return res.set('Cache-Control', 'public, max-age=60').status(200).json(list);
    }),
  );

  router.get(
    '/public/professionals/:id',
    asyncRoute(async (req, res) => {
      const profile = await findPublic(deps.pool, req.params['id'] ?? '');
      if (!profile) return res.status(404).json(NOT_FOUND_BODY);
      return res.set('Cache-Control', 'public, max-age=60').status(200).json(profile);
    }),
  );

  return router;
}
