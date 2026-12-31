import { allKeys } from '../checks/keys';
import type { Queryable } from '../shared/db';
import { envInt } from '../shared/env';
import type { Storage } from '../storage/storage';

export interface CleanupConfig {
  /** An upload that nobody finished is removed after this many seconds. */
  unfinishedSeconds: number;
  /** A rejected file keeps its row this long, so the owner can read the reason. */
  rejectedSeconds: number;
  intervalSeconds: number;
}

export function cleanupConfigFromEnv(): CleanupConfig {
  return {
    unfinishedSeconds: envInt('MEDIA_UNFINISHED_UPLOAD_SECONDS', 24 * 3600),
    rejectedSeconds: envInt('MEDIA_REJECTED_RETENTION_SECONDS', 3600),
    intervalSeconds: envInt('MEDIA_CLEANUP_INTERVAL_SECONDS', 60),
  };
}

export interface SweepResult {
  deleted: number;
  failed: number;
}

const ATTEMPTS = 3;
const BATCH = 100;
const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Marks the rows that must go: unfinished uploads and old rejected files. Returns the count. */
export async function queueExpired(pool: Queryable, config: CleanupConfig): Promise<number> {
  const { rows } = (await pool.query(
    `UPDATE media.media_files SET state = 'deleting'
     WHERE (state IN ('uploading', 'checking') AND created_at < now() - make_interval(secs => $1))
        OR (state = 'rejected' AND checked_at < now() - make_interval(secs => $2))
     RETURNING id`,
    [config.unfinishedSeconds, config.rejectedSeconds],
  )) as { rows: unknown[] };
  return rows.length;
}

/**
 * Deletes every stored object of each `deleting` row, then the row. The row goes last, because it
 * holds the storage key. A storage error is retried, then the row stays `deleting` for the next
 * sweep. A delete of a missing key is not an error, so a repeat run is safe.
 * `accountId` limits the sweep to one account.
 */
export async function sweepDeleting(
  deps: { pool: Queryable; storage: Storage | null; sleep?: (ms: number) => Promise<void> },
  accountId?: string,
): Promise<SweepResult> {
  const { rows } = (await deps.pool.query(
    `SELECT id, owner_account_id, storage_key FROM media.media_files
     WHERE state = 'deleting' AND ($1::uuid IS NULL OR owner_account_id = $1) ORDER BY last_cleanup_attempt NULLS FIRST, created_at LIMIT ${BATCH}`,
    [accountId ?? null],
  )) as { rows: { id: string; owner_account_id: string; storage_key: string }[] };

  const result: SweepResult = { deleted: 0, failed: 0 };
  for (const row of rows) {
    try {
      if (deps.storage === null) throw new Error('No storage is configured.');
      const { storage } = deps;
      await withRetry(
        () =>
          Promise.all(
            allKeys(row.owner_account_id, row.id, row.storage_key).map((key) =>
              storage.delete(key),
            ),
          ),
        deps.sleep ?? defaultSleep,
      );
      await deps.pool.query("DELETE FROM media.media_files WHERE id = $1 AND state = 'deleting'", [
        row.id,
      ]);
      result.deleted += 1;
    } catch (error) {
      console.error(`Clean-up of file ${row.id} failed. It stays queued.`, error);
      result.failed += 1;
      await deps.pool
        .query('UPDATE media.media_files SET last_cleanup_attempt = now() WHERE id = $1', [row.id])
        .catch(() => undefined);
    }
  }
  return result;
}

async function withRetry(
  action: () => Promise<unknown>,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await action();
      return;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
      await sleep(200 * 2 ** (attempt - 1));
    }
  }
}

/**
 * Sweeps until no row is left, so an account with more than 100 files is erased in one call.
 * It stops when a pass deletes nothing: the rows that remain failed, and the caller sees them.
 */
export async function sweepAll(
  deps: Parameters<typeof sweepDeleting>[0],
  accountId?: string,
): Promise<SweepResult> {
  const total: SweepResult = { deleted: 0, failed: 0 };
  for (;;) {
    const pass = await sweepDeleting(deps, accountId);
    total.deleted += pass.deleted;
    total.failed = pass.failed;
    if (pass.deleted === 0 || pass.deleted + pass.failed < BATCH) return total;
  }
}

/** Runs the clean-up on a timer. Returns a function that stops it. */
export function startCleanup(
  deps: { pool: Queryable; storage: Storage | null },
  config: CleanupConfig,
): () => void {
  let running = false;
  const tick = async (): Promise<void> => {
    if (running || deps.storage === null) return;
    running = true;
    try {
      await queueExpired(deps.pool, config);
      await sweepDeleting(deps);
    } catch (error) {
      console.error('Clean-up run failed:', error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), config.intervalSeconds * 1000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
