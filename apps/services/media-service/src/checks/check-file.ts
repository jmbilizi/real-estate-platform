import type { Queryable } from '../shared/db';
import type { Storage } from '../storage/storage';
import { MEDIA_COLUMNS, type MediaRow } from '../uploads/media-row';
import { allKeys, variantKey } from './keys';
import { type PixelLimits, processImage, type VariantName } from './process-image';
import { type CheckQueue, createCheckQueue } from './queue';
import { scanBeforeReady } from './scan';

export interface CheckDeps {
  pool: Queryable;
  storage: Storage;
  maxBytes: number;
  maxPixels: PixelLimits;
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
  const { rows: updated } = (await pool.query(
    `UPDATE media.media_files SET state = 'ready', width = $2, height = $3, checked_at = now()
     WHERE id = $1 AND state = 'checking' RETURNING id`,
    [row.id, result.width, result.height],
  )) as { rows: unknown[] };
  if (updated.length === 0) {
    // An erasure or a clean-up took the row while the check ran. The copies would have no owner.
    for (const key of allKeys(row.owner_account_id, row.id, row.storage_key)) {
      await storage.delete(key);
    }
    return;
  }
  await storage.delete(row.storage_key);
}

/** The queue that the app and the timer share. Each check runs `checkFile`. */
export function createFileChecks(
  pool: Queryable,
  storage: Storage | null,
  limits: { maxBytes: number; maxPixels: PixelLimits },
): CheckQueue {
  return createCheckQueue(async (id) => {
    if (storage === null) return;
    await checkFile({ pool, storage, maxBytes: limits.maxBytes, maxPixels: limits.maxPixels }, id);
  });
}

/**
 * A restart or a storage error leaves a row `checking`. The timer puts each row that waited
 * longer than `afterSeconds` back in the queue. A repeat check is safe.
 */
export async function requeueStuck(
  pool: Queryable,
  checks: CheckQueue,
  afterSeconds: number,
): Promise<number> {
  const { rows } = (await pool.query(
    `SELECT id FROM media.media_files
     WHERE state = 'checking' AND checking_since < now() - make_interval(secs => $1) LIMIT 100`,
    [afterSeconds],
  )) as { rows: { id: string }[] };
  for (const { id } of rows) checks.enqueue(id);
  return rows.length;
}

export function startRequeue(
  pool: Queryable,
  checks: CheckQueue,
  afterSeconds: number,
): () => void {
  const timer = setInterval(() => {
    requeueStuck(pool, checks, afterSeconds).catch((error: unknown) =>
      console.error('Re-queue of stuck checks failed:', error),
    );
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
