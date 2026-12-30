import { type Queryable, transaction } from '../shared/db';

/**
 * Removes the rows of one account from the `connect` schema. Posts lose the author and the text.
 * Memberships go with the member (ON DELETE CASCADE). Returns the number of members removed.
 */
export async function eraseAccount(pool: Queryable, accountId: string): Promise<number> {
  // The lock of join and leave. A join in flight finishes first, so it cannot bring the member back.
  return transaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [accountId]);
    // A post stays as a removed post, so its replies keep their place.
    await client.query(
      `UPDATE connect.posts SET deleted_at = COALESCE(deleted_at, now()), author_id = NULL,
              posted_by = NULL, title = NULL, body = NULL,
              review_state = NULLIF(review_state, 'under_review')
        WHERE author_id = $1 OR posted_by = $1`,
      [accountId],
    );
    // The replies of other people stay.
    await client.query(
      `UPDATE connect.replies SET deleted_at = COALESCE(deleted_at, now()), author_id = NULL,
              posted_by = NULL, body = NULL,
              review_state = NULLIF(review_state, 'under_review')
        WHERE author_id = $1 OR posted_by = $1`,
      [accountId],
    );
    await client.query('UPDATE connect.reports SET reporter_id = NULL WHERE reporter_id = $1', [
      accountId,
    ]);
    // The audit table is append-only. This function clears the person from it, and nothing else.
    await client.query('SELECT connect.erase_decisions_of($1)', [accountId]);
    await client.query('SELECT connect.erase_catalog_audit_of($1)', [accountId]);
    const { rows } = await client.query(
      'DELETE FROM connect.members WHERE account_id = $1 RETURNING account_id',
      [accountId],
    );
    return rows.length;
  });
}
