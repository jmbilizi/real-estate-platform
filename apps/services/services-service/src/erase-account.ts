import type { Queryable } from './shared/db';

/**
 * Removes the rows of one account from the `services` schema. Returns the profile count. The
 * profile versions go with the profile (ON DELETE CASCADE).
 */
export async function eraseAccount(pool: Queryable, accountId: string): Promise<number> {
  const result = (await pool.query(
    'DELETE FROM services.profiles WHERE account_id = $1 RETURNING id',
    [accountId],
  )) as { rows: unknown[] };
  return result.rows.length;
}
