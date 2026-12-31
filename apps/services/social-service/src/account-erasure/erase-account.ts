import { type Queryable, transaction } from '../shared/db';

/**
 * Removes the rows of one account from the `connect` schema. Memberships go with the member
 * (ON DELETE CASCADE). Returns the number of members removed.
 */
export async function eraseAccount(pool: Queryable, accountId: string): Promise<number> {
  // The lock of join and leave. A join in flight finishes first, so it cannot bring the member back.
  return transaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [accountId]);
    const { rows } = await client.query(
      'DELETE FROM connect.members WHERE account_id = $1 RETURNING account_id',
      [accountId],
    );
    return rows.length;
  });
}
