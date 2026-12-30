import { type Database, inTransaction } from './shared/db';

/**
 * Removes the rows of one account from the `services` schema and returns the row count.
 * A consumer's requests and their events go with the account: the request holds a name, an email,
 * an address and text. A request to an erased professional stays, because it belongs to the consumer.
 * Profile versions go with the profile (ON DELETE CASCADE). The audit table is append-only, so this
 * transaction sets `services.erasing` for itself: it deletes the audit rows of the account's profile
 * and clears the actor id on the rows that the account decided as staff.
 */
export function eraseAccount(db: Database, accountId: string): Promise<number> {
  return inTransaction(db, async (tx) => {
    // The lock of a send in flight: its row commits before this delete, or the send waits.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `services:req:account:${accountId}`,
    ]);
    await tx.query("SELECT set_config('services.erasing', 'on', true)");
    const count = (rows: unknown[]): number => rows.length;
    const audit = await tx.query(
      `DELETE FROM services.profile_decisions
        WHERE profile_id IN (SELECT id FROM services.profiles WHERE account_id = $1) RETURNING id`,
      [accountId],
    );
    const actor = await tx.query(
      `UPDATE services.profile_decisions SET actor_account_id = NULL
        WHERE actor_account_id = $1 RETURNING id`,
      [accountId],
    );
    // Events hold no personal text, but they name the request. They go before the request.
    const events = await tx.query(
      `DELETE FROM services.service_request_events
        WHERE request_id IN
          (SELECT id FROM services.service_requests WHERE consumer_account_id = $1) RETURNING id`,
      [accountId],
    );
    const requests = await tx.query(
      'DELETE FROM services.service_requests WHERE consumer_account_id = $1 RETURNING id',
      [accountId],
    );
    const profiles = await tx.query(
      'DELETE FROM services.profiles WHERE account_id = $1 RETURNING id',
      [accountId],
    );
    return (
      count(audit.rows) +
      count(actor.rows) +
      count(events.rows) +
      count(requests.rows) +
      count(profiles.rows)
    );
  });
}
