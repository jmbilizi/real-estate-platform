import type { Queryable } from '../shared/db';

/**
 * Removes the rows of one account from the `connect` schema. Posts lose the author and the text.
 * Memberships go with the member (ON DELETE CASCADE). Returns the number of members removed.
 */
export async function eraseAccount(pool: Queryable, accountId: string): Promise<number> {
  // A post stays as a removed post, so its replies keep their place.
  await pool.query(
    `UPDATE connect.posts SET deleted_at = COALESCE(deleted_at, now()), author_id = NULL,
            posted_by = NULL, title = NULL, body = NULL,
            review_state = NULLIF(review_state, 'under_review')
      WHERE author_id = $1 OR posted_by = $1`,
    [accountId],
  );
  // The replies of other people stay.
  await pool.query(
    `UPDATE connect.replies SET deleted_at = COALESCE(deleted_at, now()), author_id = NULL,
            posted_by = NULL, body = NULL,
            review_state = NULLIF(review_state, 'under_review')
      WHERE author_id = $1 OR posted_by = $1`,
    [accountId],
  );
  await pool.query('UPDATE connect.reports SET reporter_id = NULL WHERE reporter_id = $1', [
    accountId,
  ]);
  // The audit table is append-only. This function clears the person from it, and nothing else.
  await pool.query('SELECT connect.erase_decisions_of($1)', [accountId]);
  await pool.query('SELECT connect.erase_catalog_audit_of($1)', [accountId]);
  const { rows } = await pool.query(
    'DELETE FROM connect.members WHERE account_id = $1 RETURNING account_id',
    [accountId],
  );
  return rows.length;
}
