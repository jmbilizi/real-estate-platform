import type { CredentialChange, CredentialInput, OwnerCredential } from '@services/contracts';
import type { Queryable } from '../shared/db';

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
}

export const CREDENTIAL_COLUMNS = `id, category_id, kind, type, number, state,
  to_char(expires_on, 'YYYY-MM-DD') AS expires_on, check_result, checked_at, check_register`;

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
});

/** The provider of one account, or null. Every credential route starts here, so another account sees 404. */
const providerIdOf = async (db: Queryable, accountId: string): Promise<string | null> =>
  (
    (await db.query('SELECT id FROM services.service_providers WHERE account_id = $1', [accountId]))
      .rows[0] as { id: string } | undefined
  )?.id ?? null;

export type CredentialResult =
  | { kind: 'ok'; credential: OwnerCredential }
  | { kind: 'no_provider' | 'not_found' | 'category_not_on_profile' };

export async function listCredentials(
  db: Queryable,
  accountId: string,
): Promise<OwnerCredential[] | null> {
  const providerId = await providerIdOf(db, accountId);
  if (!providerId) return null;
  const { rows } = await db.query(
    `SELECT ${CREDENTIAL_COLUMNS} FROM services.service_provider_credentials
      WHERE provider_id = $1 ORDER BY created_at, id`,
    [providerId],
  );
  return (rows as CredentialRow[]).map(toCredential);
}

/** A credential belongs to a category of the working copy of the profile. */
export async function addCredential(
  db: Queryable,
  accountId: string,
  input: CredentialInput,
): Promise<CredentialResult> {
  const providerId = await providerIdOf(db, accountId);
  if (!providerId) return { kind: 'no_provider' };
  const held = await db.query(
    `SELECT 1 FROM services.service_provider_categories
      WHERE provider_id = $1 AND category_id = $2 AND copy = 'draft'`,
    [providerId, input.categoryId],
  );
  if (held.rows.length === 0) return { kind: 'category_not_on_profile' };
  const { rows } = await db.query(
    `INSERT INTO services.service_provider_credentials
       (provider_id, category_id, kind, type, number, state, expires_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${CREDENTIAL_COLUMNS}`,
    [
      providerId,
      input.categoryId,
      input.kind,
      input.type,
      input.number,
      input.state ?? null,
      input.expiresOn ?? null,
    ],
  );
  return { kind: 'ok', credential: toCredential((rows as CredentialRow[])[0] as CredentialRow) };
}

/** A change of any field clears the staff check. The same values keep it. */
export async function changeCredential(
  db: Queryable,
  accountId: string,
  id: string,
  change: CredentialChange,
): Promise<CredentialResult> {
  const providerId = await providerIdOf(db, accountId);
  if (!providerId) return { kind: 'no_provider' };
  const { rows } = await db.query(
    `UPDATE services.service_provider_credentials SET
       check_result = CASE WHEN (type, number, state, expires_on)
                              IS NOT DISTINCT FROM ($3::text, $4::text, $5::text, $6::date)
                      THEN check_result END,
       checked_at = CASE WHEN (type, number, state, expires_on)
                            IS NOT DISTINCT FROM ($3::text, $4::text, $5::text, $6::date)
                    THEN checked_at END,
       check_register = CASE WHEN (type, number, state, expires_on)
                                IS NOT DISTINCT FROM ($3::text, $4::text, $5::text, $6::date)
                        THEN check_register END,
       type = $3, number = $4, state = $5, expires_on = $6::date, updated_at = now()
     WHERE id = $1 AND provider_id = $2 RETURNING ${CREDENTIAL_COLUMNS}`,
    [id, providerId, change.type, change.number, change.state ?? null, change.expiresOn ?? null],
  );
  const row = (rows as CredentialRow[])[0];
  return row ? { kind: 'ok', credential: toCredential(row) } : { kind: 'not_found' };
}

export async function removeCredential(
  db: Queryable,
  accountId: string,
  id: string,
): Promise<'removed' | 'no_provider' | 'not_found'> {
  const providerId = await providerIdOf(db, accountId);
  if (!providerId) return 'no_provider';
  const { rows } = await db.query(
    'DELETE FROM services.service_provider_credentials WHERE id = $1 AND provider_id = $2 RETURNING id',
    [id, providerId],
  );
  return rows.length > 0 ? 'removed' : 'not_found';
}

/**
 * The names of the categories of the working copy whose licence rule is `required` and that have no
 * licence. The rule is the column of the category row. A child category uses its own row.
 */
export async function categoriesWithoutLicence(
  db: Queryable,
  providerId: string,
): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT c.name FROM services.service_provider_categories pc
       JOIN services.service_categories c ON c.id = pc.category_id
      WHERE pc.provider_id = $1 AND pc.copy = 'draft' AND c.licence_rule = 'required'
        AND NOT EXISTS (
          SELECT 1 FROM services.service_provider_credentials cr
           WHERE cr.provider_id = pc.provider_id AND cr.category_id = pc.category_id
             AND cr.kind = 'licence')
      ORDER BY c.sort_order, c.name`,
    [providerId],
  );
  return (rows as { name: string }[]).map((r) => r.name);
}
