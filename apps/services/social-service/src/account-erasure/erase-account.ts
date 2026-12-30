import type { Queryable } from '../shared/db';

/**
 * Removes the rows of one account from the `connect` schema. Memberships go with the member
 * (ON DELETE CASCADE). Returns the number of members removed.
 */
export async function eraseAccount(pool: Queryable, accountId: string): Promise<number> {
  const { rows } = await pool.query(
    'DELETE FROM connect.members WHERE account_id = $1 RETURNING account_id',
    [accountId],
  );
  return rows.length;
}
