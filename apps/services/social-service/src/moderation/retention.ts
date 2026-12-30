import type { Queryable } from '../shared/db';

export const DECISION_TEXT_RETENTION_DAYS = 365;

/**
 * Clears the text of decisions older than one year. The decision, the reason and the actor stay.
 * Returns the number of decisions cleared. Nothing calls it yet: a scheduled job must.
 */
export async function purgeDecisionText(
  pool: Queryable,
  olderThanDays = DECISION_TEXT_RETENTION_DAYS,
): Promise<number> {
  const { rows } = await pool.query('SELECT connect.purge_decision_text($1) AS cleared', [
    olderThanDays,
  ]);
  return (rows[0] as { cleared: number }).cleared;
}
