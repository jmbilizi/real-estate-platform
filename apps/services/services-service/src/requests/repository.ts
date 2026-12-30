import type { RequestCreated, RequestInput } from '@services/contracts';
import { type Database, inTransaction, type Queryable } from '../shared/db';
import type { RequestLimits } from './limits';

export type CreateOutcome =
  | { kind: 'created'; request: RequestCreated }
  | { kind: 'no_professional' }
  | { kind: 'own_profile' }
  | { kind: 'wrong_category' }
  | { kind: 'account_limit' }
  | { kind: 'professional_limit' }
  | { kind: 'already_open' };

interface ProfileRow {
  account_id: string;
  published: { categories: string[] } | null;
  is_public: boolean;
}

/**
 * One transaction moves a request to a new state and writes the event. Every state change goes
 * through here. The event holds no personal text.
 */
export async function recordEvent(
  tx: Queryable,
  event: { requestId: string; action: 'sent' | 'withdrawn'; from: string | null; to: string },
): Promise<void> {
  await tx.query(
    `INSERT INTO services.service_request_events (request_id, action, from_state, to_state)
     VALUES ($1, $2, $3, $4)`,
    [event.requestId, event.action, event.from, event.to],
  );
}

const lock = (tx: Queryable, key: string): Promise<unknown> =>
  tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);

const countSince = async (tx: Queryable, column: string, id: string): Promise<number> => {
  const { rows } = await tx.query(
    `SELECT count(*)::int AS n FROM services.service_requests
      WHERE ${column} = $1 AND created_at > now() - interval '24 hours'`,
    [id],
  );
  return (rows[0] as { n: number }).n;
};

/**
 * Creates one open request. The two locks make the limit checks hold for parallel calls: the
 * account lock comes first, then the professional lock, always in that order. The partial unique
 * index `service_requests_one_open` holds the one-open-request rule in the database.
 * `email` comes from the verified token.
 */
export function createRequest(
  db: Database,
  args: { accountId: string; email: string; input: RequestInput; limits: RequestLimits },
): Promise<CreateOutcome> {
  const { accountId, email, limits } = args;
  // Postgres reads a uuid in any case as one value. The lock key and the index key must too.
  const professionalId = args.input.professionalId.toLowerCase();
  const homeId = args.input.homeId?.toLowerCase();
  const input = { ...args.input, professionalId, homeId };
  return inTransaction(db, async (tx): Promise<CreateOutcome> => {
    await lock(tx, `services:req:account:${accountId}`);
    await lock(tx, `services:req:professional:${input.professionalId}`);

    const found = await tx.query(
      'SELECT account_id, published, is_public FROM services.profiles WHERE id = $1',
      [input.professionalId],
    );
    const profile = found.rows[0] as ProfileRow | undefined;
    if (!profile?.is_public || !profile.published) return { kind: 'no_professional' };
    if (profile.account_id === accountId) return { kind: 'own_profile' };
    if (!profile.published.categories.includes(input.category)) return { kind: 'wrong_category' };

    if ((await countSince(tx, 'consumer_account_id', accountId)) >= limits.perAccountPerDay) {
      return { kind: 'account_limit' };
    }
    if (
      (await countSince(tx, 'professional_id', input.professionalId)) >=
      limits.perProfessionalPerDay
    ) {
      return { kind: 'professional_limit' };
    }

    try {
      // A failed insert aborts the transaction, so the savepoint keeps the answer clean.
      await tx.query('SAVEPOINT insert_request');
      const inserted = await tx.query(
        `INSERT INTO services.service_requests
           (consumer_account_id, professional_id, category, home_id, home_key, consumer_name,
            consumer_email, address, facts, answers, notes, consent_version, consented_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
         RETURNING id, state, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at`,
        [
          accountId,
          input.professionalId,
          input.category,
          homeId ?? null,
          homeId ?? '',
          input.contactName,
          email,
          input.address ?? null,
          JSON.stringify(input.facts),
          JSON.stringify(input.answers),
          input.notes ? input.notes : null,
          input.consentVersion,
        ],
      );
      const row = inserted.rows[0] as { id: string; state: 'open'; created_at: string };
      await recordEvent(tx, { requestId: row.id, action: 'sent', from: null, to: 'open' });
      return {
        kind: 'created',
        request: { id: row.id, state: row.state, createdAt: row.created_at },
      };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        await tx.query('ROLLBACK TO SAVEPOINT insert_request');
        return { kind: 'already_open' };
      }
      throw error;
    }
  });
}
