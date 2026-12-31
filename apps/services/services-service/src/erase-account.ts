import type { Queryable } from './shared/db';

/**
 * Removes the account from the `services` schema. Returns the row count. A category audit row
 * stays, without the actor, because it records a change of the catalog and not a person.
 */
export async function eraseAccount(pool: Queryable, accountId: string): Promise<number> {
  const { rows } = await pool.query(
    `UPDATE services.service_category_audit SET actor_account_id = NULL
     WHERE actor_account_id = $1 RETURNING id`,
    [accountId],
  );
  return rows.length;
}
