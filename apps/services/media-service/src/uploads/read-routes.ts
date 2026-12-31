import { Router } from 'express';
import { type InternalMedia, NOT_FOUND_BODY } from '@media/contracts';
import { variantKey } from '../checks/keys';
import { type VariantName, VARIANTS } from '../checks/process-image';
import { ACCOUNT_ID_PATTERN } from '../shared/account-id';
import type { Queryable } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { requireInternalKey } from '../shared/internal-key';
import type { Storage } from '../storage/storage';

export interface ReadDeps {
  pool: Queryable;
  /** Null when no storage is configured: the address then answers 404. */
  storage: Storage | null;
  internalKey?: () => string | undefined;
  /** Lifetime of the short link, in seconds. */
  linkSeconds?: number;
}

const isVariant = (value: string): value is VariantName => Object.keys(VARIANTS).includes(value);

/**
 * `GET /media/:id/:size` is the stable media address. It has no sign-in: a photo is public once
 * it is `ready`. It answers a short link to a copy, never a link to the upload. Any other state
 * answers 404. `GET /internal/media/:id` tells another service if a file is `ready` and who owns it.
 */
export function createReadRouter(deps: ReadDeps): Router {
  const router = Router();
  const linkSeconds = deps.linkSeconds ?? 60;
  const readKey = deps.internalKey ?? (() => process.env.ACCOUNT_SERVICE_INTERNAL_KEY);

  router.get(
    '/media/:id/:size',
    asyncRoute(async (req, res) => {
      const { id = '', size = '' } = req.params;
      if (!ACCOUNT_ID_PATTERN.test(id) || !isVariant(size) || deps.storage === null) {
        return res.status(404).json(NOT_FOUND_BODY);
      }
      const { rows } = (await deps.pool.query(
        "SELECT owner_account_id FROM media.media_files WHERE id = $1 AND state = 'ready'",
        [id],
      )) as { rows: { owner_account_id: string }[] };
      const owner = rows[0]?.owner_account_id;
      if (owner === undefined) return res.status(404).json(NOT_FOUND_BODY);
      const link = await deps.storage.downloadUrl(variantKey(owner, id, size), linkSeconds);
      // The browser may reuse the redirect for less than the lifetime of the link.
      return res
        .set('Cache-Control', `public, max-age=${Math.floor(linkSeconds / 2)}`)
        .redirect(302, link);
    }),
  );

  router.get(
    '/internal/media/:id',
    requireInternalKey(readKey),
    asyncRoute(async (req, res) => {
      const id = req.params['id'] ?? '';
      const { rows } = (await deps.pool.query(
        'SELECT owner_account_id, state FROM media.media_files WHERE id = $1',
        [ACCOUNT_ID_PATTERN.test(id) ? id : null],
      )) as { rows: { owner_account_id: string; state: string }[] };
      const row = rows[0];
      if (row === undefined) return res.status(404).json(NOT_FOUND_BODY);
      const body: InternalMedia = {
        id,
        ownerAccountId: row.owner_account_id,
        ready: row.state === 'ready',
      };
      return res.status(200).json(body);
    }),
  );

  return router;
}
