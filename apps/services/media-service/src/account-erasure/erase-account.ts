import type { Queryable } from '../shared/db';

/** The state of a row whose file the service must still delete from storage. */
export const DELETING_STATE = 'deleting';

/**
 * Marks the files of one account for deletion. Returns the row count.
 *
 * The row stays, with its storage key, because a later step deletes the stored file and then the
 * row. A row that is deleted here loses the key, and the file stays in storage with no owner.
 * A repeat call marks nothing and returns 0.
 */
export async function eraseAccount(pool: Queryable, accountId: string): Promise<number> {
  const result = (await pool.query(
    'UPDATE media.media_files SET state = $2 ' +
      'WHERE owner_account_id = $1 AND state <> $2 RETURNING id',
    [accountId, DELETING_STATE],
  )) as { rows: unknown[] };
  return result.rows.length;
}
