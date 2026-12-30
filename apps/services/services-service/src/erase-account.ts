import { type Database, inTransaction } from './shared/db';

/**
 * Removes the account from the `services` schema. Returns the row count. The provider goes with
 * its categories, versions and credentials (ON DELETE CASCADE). A category audit row stays, without the actor,
 * because it records a change of the catalog and not a person.
 */
export function eraseAccount(db: Database, accountId: string): Promise<number> {
  return inTransaction(db, async (tx) => {
    const count = (rows: unknown[]): number => rows.length;
    // Lets this transaction change the append-only provider audit. The setting ends with it.
    await tx.query("SELECT set_config('services.erasing', 'on', true)");
    const staff = await tx.query(
      `UPDATE services.service_provider_audit SET actor_account_id = NULL
       WHERE actor_account_id = $1 RETURNING id`,
      [accountId],
    );
    const actor = await tx.query(
      `UPDATE services.service_category_audit SET actor_account_id = NULL
       WHERE actor_account_id = $1 RETURNING id`,
      [accountId],
    );
    const providers = await tx.query(
      'DELETE FROM services.service_providers WHERE account_id = $1 RETURNING id',
      [accountId],
    );
    return count(actor.rows) + count(staff.rows) + count(providers.rows);
  });
}
