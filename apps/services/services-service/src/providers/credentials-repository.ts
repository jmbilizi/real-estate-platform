import type { CredentialChange, CredentialInput, OwnerCredential } from '@services/contracts';
import { CREDENTIALS_MAX } from '@services/contracts';
import { type Database, inTransaction, type Queryable } from '../shared/db';
import { lockByAccount, markChanged, NEXT_UPDATED_AT } from './repository';

export interface CredentialRow {
  id: string;
  category_id: string;
  kind: OwnerCredential['kind'];
  type: string;
  number: string;
  state: string | null;
  expires_on: string | null;
  check_result: OwnerCredential['checkResult'];
  checked_at: Date | null;
  check_register: string | null;
  updated_at: Date;
}

export const CREDENTIAL_COLUMNS = `id, category_id, kind, type, number, state,
  to_char(expires_on, 'YYYY-MM-DD') AS expires_on, check_result, checked_at, check_register,
  updated_at`;

export const toCredential = (r: CredentialRow): OwnerCredential => ({
  id: r.id,
  categoryId: r.category_id,
  kind: r.kind,
  type: r.type,
  number: r.number,
  state: r.state,
  expiresOn: r.expires_on,
  checkResult: r.check_result,
  checkedAt: r.checked_at ? r.checked_at.toISOString() : null,
  checkRegister: r.check_register,
  updatedAt: r.updated_at.toISOString(),
});

export type CredentialResult =
  | { kind: 'ok'; credential: OwnerCredential }
  | { kind: 'no_provider' | 'not_found' | 'locked' | 'category_not_on_profile' | 'limit' };

/** Every credential route starts from the provider of the signed-in account, so another account sees 404. */
export async function listCredentials(
  db: Queryable,
  accountId: string,
): Promise<OwnerCredential[] | null> {
  const provider = (
    (await db.query('SELECT id FROM services.service_providers WHERE account_id = $1', [accountId]))
      .rows as { id: string }[]
  )[0];
  if (!provider) return null;
  const { rows } = await db.query(
    `SELECT ${CREDENTIAL_COLUMNS} FROM services.service_provider_credentials
      WHERE provider_id = $1 ORDER BY created_at, id`,
    [provider.id],
  );
  return (rows as CredentialRow[]).map(toCredential);
}

/**
 * A credential belongs to a category of the working copy. The routes below lock the provider, like
 * the profile routes do: a provider in `pending_review` gives `locked`. A real change of an
 * approved provider sends it back to review.
 */
export function addCredential(
  db: Database,
  accountId: string,
  input: CredentialInput,
): Promise<CredentialResult> {
  return inTransaction(db, async (tx): Promise<CredentialResult> => {
    const provider = await lockByAccount(tx, accountId);
    if (!provider) return { kind: 'no_provider' };
    if (provider.status === 'pending_review') return { kind: 'locked' };
    const held = await tx.query(
      `SELECT 1 FROM services.service_provider_categories
        WHERE provider_id = $1 AND category_id = $2 AND copy = 'draft'`,
      [provider.id, input.categoryId],
    );
    if (held.rows.length === 0) return { kind: 'category_not_on_profile' };
    const count = await tx.query(
      'SELECT count(*)::int AS n FROM services.service_provider_credentials WHERE provider_id = $1',
      [provider.id],
    );
    if ((count.rows[0] as { n: number }).n >= CREDENTIALS_MAX) return { kind: 'limit' };
    const { rows } = await tx.query(
      `INSERT INTO services.service_provider_credentials
         (provider_id, category_id, kind, type, number, state, expires_on)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${CREDENTIAL_COLUMNS}`,
      [
        provider.id,
        input.categoryId,
        input.kind,
        input.type,
        input.number,
        input.state ?? null,
        input.expiresOn ?? null,
      ],
    );
    await markChanged(tx, provider);
    return { kind: 'ok', credential: toCredential((rows as CredentialRow[])[0] as CredentialRow) };
  });
}

const same = (r: CredentialRow, c: CredentialChange): boolean =>
  r.type === c.type &&
  r.number === c.number &&
  r.state === (c.state ?? null) &&
  r.expires_on === (c.expiresOn ?? null);

/** A change of any field clears the staff check. The same values change nothing. */
export function changeCredential(
  db: Database,
  accountId: string,
  id: string,
  change: CredentialChange,
): Promise<CredentialResult> {
  return inTransaction(db, async (tx): Promise<CredentialResult> => {
    const provider = await lockByAccount(tx, accountId);
    if (!provider) return { kind: 'no_provider' };
    if (provider.status === 'pending_review') return { kind: 'locked' };
    const current = (
      (
        await tx.query(
          `SELECT ${CREDENTIAL_COLUMNS} FROM services.service_provider_credentials
            WHERE id = $1 AND provider_id = $2`,
          [id, provider.id],
        )
      ).rows as CredentialRow[]
    )[0];
    if (!current) return { kind: 'not_found' };
    if (same(current, change)) return { kind: 'ok', credential: toCredential(current) };
    const { rows } = await tx.query(
      `UPDATE services.service_provider_credentials
          SET type = $2, number = $3, state = $4, expires_on = $5::date, check_result = NULL,
              checked_at = NULL, check_register = NULL, updated_at = ${NEXT_UPDATED_AT}
        WHERE id = $1 RETURNING ${CREDENTIAL_COLUMNS}`,
      [id, change.type, change.number, change.state ?? null, change.expiresOn ?? null],
    );
    await markChanged(tx, provider);
    return { kind: 'ok', credential: toCredential((rows as CredentialRow[])[0] as CredentialRow) };
  });
}

export function removeCredential(
  db: Database,
  accountId: string,
  id: string,
): Promise<'removed' | 'no_provider' | 'not_found' | 'locked'> {
  return inTransaction(db, async (tx) => {
    const provider = await lockByAccount(tx, accountId);
    if (!provider) return 'no_provider';
    if (provider.status === 'pending_review') return 'locked';
    const { rows } = await tx.query(
      'DELETE FROM services.service_provider_credentials WHERE id = $1 AND provider_id = $2 RETURNING id',
      [id, provider.id],
    );
    if (rows.length === 0) return 'not_found';
    await markChanged(tx, provider);
    return 'removed';
  });
}
