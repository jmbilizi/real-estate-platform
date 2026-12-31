import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import {
  createUploadRequestSchema,
  errorBody,
  NOT_FOUND_BODY,
  STORAGE_UNAVAILABLE_BODY,
  TOO_MANY_FILES_BODY,
  type UploadLink,
} from '@media/contracts';
import { ACCOUNT_ID_PATTERN } from '../shared/account-id';
import type { IntrospectionClient } from '../shared/account-introspection';
import { callerOf, requireAccount } from '../shared/caller';
import type { UploadLimits } from '../shared/config';
import { type Queryable, withAccountLock } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import type { Storage } from '../storage/storage';
import type { CheckQueue } from '../checks/queue';
import { MEDIA_COLUMNS, type MediaRow, toMediaFile } from './media-row';

export interface UploadDeps {
  pool: Queryable;
  introspection: IntrospectionClient;
  /** Null when no storage is configured. */
  storage: Storage | null;
  limits: UploadLimits;
  checks: CheckQueue;
}

/** The key of the file as the browser uploads it. Part 2 deletes it after the check. */
export const uploadKey = (accountId: string, id: string): string => `uploads/${accountId}/${id}`;

// A new row counts as open for 24 hours. Rejected and queued rows do not count as files.
const INSERT_WITHIN_LIMITS = `
  INSERT INTO media.media_files (id, owner_account_id, purpose, content_type, size_bytes, storage_key)
  SELECT $1, $2, $3, $4, $5, $6
  WHERE (SELECT count(*) FROM media.media_files
         WHERE owner_account_id = $2 AND state = 'uploading'
           AND created_at > now() - interval '24 hours') < $7
    AND (SELECT count(*) FROM media.media_files
         WHERE owner_account_id = $2 AND state NOT IN ('rejected', 'deleting')) < $8
  RETURNING id`;

/** The routes of the owner. None is in a gateway route yet. */
export function createUploadsRouter(deps: UploadDeps): Router {
  const router = Router();
  const { pool, storage, limits } = deps;
  const account = requireAccount(deps.introspection);

  router.post(
    '/media/uploads',
    account,
    asyncRoute(async (req, res) => {
      if (storage === null) return res.status(503).json(STORAGE_UNAVAILABLE_BODY);
      const parsed = createUploadRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json(errorBody('invalid_request', 'Purpose, type or size is not valid.'));
      }
      const { purpose, contentType, sizeBytes } = parsed.data;
      if (!limits.purposes.includes(purpose)) {
        return res.status(400).json(errorBody('invalid_request', 'This purpose is not allowed.'));
      }
      if (sizeBytes > limits.maxBytes) {
        return res.status(400).json(errorBody('invalid_request', 'The file is too large.'));
      }
      const accountId = callerOf(res);
      const id = randomUUID();
      const key = uploadKey(accountId, id);
      // One lock per account: parallel requests must not all pass the same count.
      const inserted = (await withAccountLock(pool, accountId, (db) =>
        db.query(INSERT_WITHIN_LIMITS, [
          id,
          accountId,
          purpose,
          contentType,
          sizeBytes,
          key,
          limits.maxOpenUploads,
          limits.maxFiles,
        ]),
      )) as { rows: unknown[] };
      if (inserted.rows.length === 0) return res.status(429).json(TOO_MANY_FILES_BODY);

      const uploadUrl = await storage.uploadUrl(key, contentType, sizeBytes, limits.linkTtlSeconds);
      const link: UploadLink = {
        id,
        uploadUrl,
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        expiresAt: new Date(Date.now() + limits.linkTtlSeconds * 1000).toISOString(),
      };
      return res.status(201).json(link);
    }),
  );

  router.get(
    '/media/files/:id',
    account,
    asyncRoute(async (req, res) => {
      const id = req.params['id'] ?? '';
      if (!ACCOUNT_ID_PATTERN.test(id)) return res.status(404).json(NOT_FOUND_BODY);
      const { rows } = (await pool.query(
        `SELECT ${MEDIA_COLUMNS} FROM media.media_files WHERE id = $1 AND owner_account_id = $2`,
        [id, callerOf(res)],
      )) as { rows: MediaRow[] };
      // Another owner's file answers 404, so an id does not leak.
      const row = rows[0];
      return row === undefined
        ? res.status(404).json(NOT_FOUND_BODY)
        : res.status(200).json(toMediaFile(row));
    }),
  );

  // The browser calls this after the PUT. A repeat call runs the check again while the row is
  // `checking`, so a check that a restart cut short can be retried.
  router.post(
    '/media/files/:id/complete',
    account,
    asyncRoute(async (req, res) => {
      const id = req.params['id'] ?? '';
      if (!ACCOUNT_ID_PATTERN.test(id)) return res.status(404).json(NOT_FOUND_BODY);
      if (storage === null) return res.status(503).json(STORAGE_UNAVAILABLE_BODY);
      const { rows } = (await pool.query(
        `UPDATE media.media_files SET state = 'checking',
           checking_since = CASE WHEN state = 'uploading' THEN now() ELSE checking_since END
         WHERE id = $1 AND owner_account_id = $2 AND state IN ('uploading', 'checking')
         RETURNING ${MEDIA_COLUMNS}`,
        [id, callerOf(res)],
      )) as { rows: MediaRow[] };
      const started = rows[0];
      if (started !== undefined) {
        deps.checks.enqueue(id);
        return res.status(202).json(toMediaFile(started));
      }
      const { rows: current } = (await pool.query(
        `SELECT ${MEDIA_COLUMNS} FROM media.media_files
         WHERE id = $1 AND owner_account_id = $2 AND state IN ('ready', 'rejected')`,
        [id, callerOf(res)],
      )) as { rows: MediaRow[] };
      const done = current[0];
      return done === undefined
        ? res.status(404).json(NOT_FOUND_BODY)
        : res.status(200).json(toMediaFile(done));
    }),
  );

  return router;
}
