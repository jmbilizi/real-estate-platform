import { sweepDeleting } from '../cleanup/cleanup';
import type { Queryable } from '../shared/db';
import type { Storage } from '../storage/storage';

/** The state of a row whose stored files the service must still delete. */
export const DELETING_STATE = 'deleting';

export interface ErasureResult {
  /** Files removed from storage and from the table. */
  deleted: number;
  /** Files that stay queued. The route then answers 503, so the caller retries. */
  failed: number;
}

/**
 * Erases the files of one account: mark the rows `deleting`, delete each stored object, then
 * delete the row. A row keeps its storage key until the object is gone, so a failure loses no key.
 * A repeat call finds nothing new and returns zero counts. It also finishes rows that an earlier
 * failed call left `deleting`.
 */
export async function eraseAccount(
  deps: { pool: Queryable; storage: Storage | null; sleep?: (ms: number) => Promise<void> },
  accountId: string,
): Promise<ErasureResult> {
  await deps.pool.query(
    'UPDATE media.media_files SET state = $2 WHERE owner_account_id = $1 AND state <> $2',
    [accountId, DELETING_STATE],
  );
  return sweepDeleting(deps, accountId);
}
