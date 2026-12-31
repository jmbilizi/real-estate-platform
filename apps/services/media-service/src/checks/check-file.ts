import type { Queryable } from '../shared/db';
import type { Storage } from '../storage/storage';
import { MEDIA_COLUMNS, type MediaRow } from '../uploads/media-row';
import { variantKey } from './keys';
import { processImage, type VariantName } from './process-image';
import { scanBeforeReady } from './scan';

export interface CheckDeps {
  pool: Queryable;
  storage: Storage;
  maxBytes: number;
  maxPixels: number;
}

async function reject(deps: CheckDeps, row: MediaRow, reason: string): Promise<void> {
  // The bad file is deleted first. If the delete fails, the row stays `checking` and a retry runs.
  await deps.storage.delete(row.storage_key);
  await deps.pool.query(
    `UPDATE media.media_files SET state = 'rejected', rejection_reason = $2, checked_at = now()
     WHERE id = $1 AND state = 'checking'`,
    [row.id, reason],
  );
}

/**
 * The service reads the file itself: real size, real type, decode. A bad file is deleted and its
 * row says why. A good file becomes three copies without metadata, and the upload is deleted.
 * Only the copies are ever served. A storage error throws and leaves the row `checking`.
 */
export async function checkFile(deps: CheckDeps, id: string): Promise<void> {
  const { pool, storage } = deps;
  const { rows } = (await pool.query(
    `SELECT ${MEDIA_COLUMNS} FROM media.media_files WHERE id = $1 AND state = 'checking'`,
    [id],
  )) as { rows: MediaRow[] };
  const row = rows[0];
  if (row === undefined) return;

  const size = await storage.size(row.storage_key);
  if (size === null) return reject(deps, row, 'missing_upload');
  if (size > deps.maxBytes) return reject(deps, row, 'too_large');
  if (size !== Number(row.size_bytes)) return reject(deps, row, 'size_mismatch');

  const result = await processImage(
    await storage.get(row.storage_key),
    row.content_type,
    deps.maxPixels,
  );
  if (!result.ok) return reject(deps, row, result.reason);

  const names = Object.keys(result.copies) as VariantName[];
  const scan = await scanBeforeReady(names.map((name) => result.copies[name]));
  if (!scan.clean) return reject(deps, row, scan.reason);

  for (const name of names) {
    await storage.put(
      variantKey(row.owner_account_id, row.id, name),
      result.copies[name],
      'image/webp',
    );
  }
  await pool.query(
    `UPDATE media.media_files SET state = 'ready', width = $2, height = $3, checked_at = now()
     WHERE id = $1 AND state = 'checking'`,
    [row.id, result.width, result.height],
  );
  await storage.delete(row.storage_key);
}
