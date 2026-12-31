import type { StaffDecision, StaffProvider } from '@services/contracts';
import { type Database, inTransaction, type Queryable } from '../shared/db';
import { CREDENTIAL_COLUMNS, type CredentialRow, toCredential } from './credentials-repository';
import {
  COLUMNS,
  NEXT_UPDATED_AT,
  type ProviderRow,
  publishApproved,
  toOwnerProvider,
} from './repository';

const lockProvider = async (tx: Queryable, id: string): Promise<ProviderRow | undefined> =>
  (
    (
      await tx.query(`SELECT ${COLUMNS} FROM services.service_providers WHERE id = $1 FOR UPDATE`, [
        id,
      ])
    ).rows as ProviderRow[]
  )[0];

const audit = (
  tx: Queryable,
  providerId: string,
  actor: string,
  action: StaffDecision | 'check_credential',
  credentialId: string | null,
  detail: object,
): Promise<unknown> =>
  tx.query(
    `INSERT INTO services.service_provider_audit
       (provider_id, actor_account_id, action, credential_id, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [providerId, actor, action, credentialId, JSON.stringify(detail)],
  );

/** The providers that wait for staff, oldest first. */
export async function listPending(db: Queryable): Promise<
  {
    id: string;
    businessName: string;
    categories: string[];
    submittedAt: string;
    waitingSeconds: number;
  }[]
> {
  const { rows } = await db.query(
    `SELECT p.id, p.draft->>'businessName' AS business_name, p.submitted_at,
            floor(extract(epoch FROM now() - p.submitted_at))::int AS waiting,
            COALESCE((SELECT array_agg(c.name ORDER BY c.sort_order, c.name)
                        FROM services.service_provider_categories pc
                        JOIN services.service_categories c ON c.id = pc.category_id
                       WHERE pc.provider_id = p.id AND pc.copy = 'draft'), '{}') AS categories
       FROM services.service_providers p
      WHERE p.status = 'pending_review'
      ORDER BY p.submitted_at, p.id LIMIT 100`,
  );
  return (
    rows as {
      id: string;
      business_name: string;
      submitted_at: Date;
      waiting: number;
      categories: string[];
    }[]
  ).map((r) => ({
    id: r.id,
    businessName: r.business_name,
    categories: r.categories,
    submittedAt: r.submitted_at.toISOString(),
    waitingSeconds: Math.max(0, r.waiting),
  }));
}

export async function findForStaff(db: Queryable, id: string): Promise<StaffProvider | null> {
  const row = (
    (await db.query(`SELECT ${COLUMNS} FROM services.service_providers WHERE id = $1`, [id]))
      .rows as ProviderRow[]
  )[0];
  if (!row) return null;
  const { rows } = await db.query(
    `SELECT ${CREDENTIAL_COLUMNS} FROM services.service_provider_credentials
      WHERE provider_id = $1 ORDER BY created_at, id`,
    [id],
  );
  return {
    ...(await toOwnerProvider(db, row)),
    accountId: row.account_id,
    credentials: (rows as CredentialRow[]).map(toCredential),
  };
}

/** A category whose licence rule is `required` needs a licence of it that staff checked as valid and that did not expire. */
async function categoriesWithoutValidLicence(tx: Queryable, providerId: string): Promise<string[]> {
  const { rows } = await tx.query(
    `SELECT c.name FROM services.service_provider_categories pc
       JOIN services.service_categories c ON c.id = pc.category_id
      WHERE pc.provider_id = $1 AND pc.copy = 'draft' AND c.licence_rule = 'required'
        AND NOT EXISTS (
          SELECT 1 FROM services.service_provider_credentials cr
           WHERE cr.provider_id = pc.provider_id AND cr.category_id = pc.category_id
             AND cr.kind = 'licence' AND cr.check_result = 'valid'
             AND (cr.expires_on IS NULL OR cr.expires_on >= current_date))
      ORDER BY c.sort_order, c.name`,
    [providerId],
  );
  return (rows as { name: string }[]).map((r) => r.name);
}

export type DecisionResult =
  | { kind: 'done'; provider: StaffProvider }
  | { kind: 'not_found' | 'own_provider' | 'stale' | 'wrong_status' }
  | { kind: 'unchecked_licence'; categories: string[] };

/**
 * One decision. The row lock makes a second decision at the same time see the new status and get
 * `wrong_status`. Approve needs `pending_review`. Reject needs `pending_review`. Unpublish needs a
 * public provider.
 */
export function decide(
  db: Database,
  staffAccountId: string,
  providerId: string,
  action: StaffDecision,
  version: string,
  reason?: string,
): Promise<DecisionResult> {
  return inTransaction(db, async (tx): Promise<DecisionResult> => {
    const row = await lockProvider(tx, providerId);
    if (!row) return { kind: 'not_found' };
    if (row.account_id === staffAccountId) return { kind: 'own_provider' };
    if (row.updated_at.toISOString() !== version) return { kind: 'stale' };
    const allowed = action === 'unpublish' ? row.is_public : row.status === 'pending_review';
    if (!allowed) return { kind: 'wrong_status' };
    if (action === 'approve') {
      const missing = await categoriesWithoutValidLicence(tx, row.id);
      if (missing.length > 0) return { kind: 'unchecked_licence', categories: missing };
      await publishApproved(tx, row.id);
    } else {
      const unpublish = action === 'unpublish';
      await tx.query(
        `UPDATE services.service_providers
            SET status = $2, staff_reason = $3, is_public = is_public AND NOT $4,
                updated_at = ${NEXT_UPDATED_AT}
          WHERE id = $1`,
        [row.id, unpublish ? 'unpublished' : 'rejected', reason ?? null, unpublish],
      );
    }
    await audit(tx, row.id, staffAccountId, action, null, reason ? { reason } : {});
    return { kind: 'done', provider: (await findForStaff(tx, row.id)) as StaffProvider };
  });
}

export type CheckResult =
  | { kind: 'done'; provider: StaffProvider }
  | { kind: 'not_found' | 'own_provider' | 'stale' };

/** Records the check of one credential. The date is the time of the call. */
export function checkCredential(
  db: Database,
  staffAccountId: string,
  providerId: string,
  credentialId: string,
  version: string,
  result: 'valid' | 'invalid',
  register: string,
): Promise<CheckResult> {
  return inTransaction(db, async (tx): Promise<CheckResult> => {
    const row = await lockProvider(tx, providerId);
    if (!row) return { kind: 'not_found' };
    if (row.account_id === staffAccountId) return { kind: 'own_provider' };
    const current = (
      (
        await tx.query(
          `SELECT updated_at FROM services.service_provider_credentials
            WHERE id = $1 AND provider_id = $2 FOR UPDATE`,
          [credentialId, row.id],
        )
      ).rows as { updated_at: Date }[]
    )[0];
    if (!current) return { kind: 'not_found' };
    if (current.updated_at.toISOString() !== version) return { kind: 'stale' };
    await tx.query(
      `UPDATE services.service_provider_credentials
          SET check_result = $2, checked_at = now(), check_register = $3,
              updated_at = ${NEXT_UPDATED_AT}
        WHERE id = $1`,
      [credentialId, result, register],
    );
    await audit(tx, row.id, staffAccountId, 'check_credential', credentialId, { result, register });
    return { kind: 'done', provider: (await findForStaff(tx, row.id)) as StaffProvider };
  });
}
