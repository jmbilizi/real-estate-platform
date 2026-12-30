import {
  normalizeProvider,
  type OwnerProvider,
  type ProviderInput,
  type ProviderStatus,
} from '@services/contracts';
import { type Database, inTransaction, type Queryable } from '../shared/db';

/** The text fields of one copy. The categories are rows of their own table. */
export type ProviderProfile = Omit<ProviderInput, 'categoryIds'>;

export interface ProviderRow {
  id: string;
  account_id: string;
  status: ProviderStatus;
  draft: ProviderProfile;
  published: ProviderProfile | null;
  is_public: boolean;
  staff_reason: string | null;
  submitted_at: Date | null;
  updated_at: Date;
}

export const COLUMNS =
  'id, account_id, status, draft, published, is_public, staff_reason, submitted_at, updated_at';

/**
 * The new `updated_at` of a provider: in milliseconds, and always later than the old one. Staff
 * send it back as the version they read.
 */
export const NEXT_UPDATED_AT = `GREATEST(date_trunc('milliseconds', clock_timestamp()),
  date_trunc('milliseconds', updated_at) + interval '1 millisecond')`;

type CategoryCopy = 'draft' | 'published';

interface CategoryRow {
  id: string;
  slug: string;
  name: string;
  open_for_providers: boolean;
}

export async function categoriesOf(
  db: Queryable,
  providerId: string,
  copy: CategoryCopy,
): Promise<OwnerProvider['categories']> {
  const { rows } = await db.query(
    `SELECT c.id, c.slug, c.name, c.open_for_providers
       FROM services.service_provider_categories pc
       JOIN services.service_categories c ON c.id = pc.category_id
      WHERE pc.provider_id = $1 AND pc.copy = $2
      ORDER BY c.sort_order, c.name`,
    [providerId, copy],
  );
  return (rows as CategoryRow[]).map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    openForProviders: r.open_for_providers,
  }));
}

export async function toOwnerProvider(db: Queryable, row: ProviderRow): Promise<OwnerProvider> {
  return {
    id: row.id,
    status: row.status,
    profile: row.draft,
    categories: await categoriesOf(db, row.id, 'draft'),
    staffReason: row.staff_reason,
    isPublic: row.is_public,
    submittedAt: row.submitted_at ? row.submitted_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * The reviewed content in a fixed order. jsonb keeps its own key order, so a serialised object can
 * differ after a read.
 */
const contentKey = (p: ProviderProfile, categoryIds: readonly string[]): string =>
  JSON.stringify([
    p.businessName,
    p.about,
    p.yearsInBusiness ?? null,
    p.languages,
    [...p.servicePlaces].sort(),
    [...categoryIds].sort(),
  ]);

const splitInput = (input: ProviderInput): [ProviderProfile, string[]] => {
  const { categoryIds, ...profile } = normalizeProvider(input);
  return [profile, categoryIds];
};

async function setCategories(
  tx: Queryable,
  providerId: string,
  copy: CategoryCopy,
  categoryIds: readonly string[],
): Promise<void> {
  await tx.query(
    'DELETE FROM services.service_provider_categories WHERE provider_id = $1 AND copy = $2',
    [providerId, copy],
  );
  await tx.query(
    `INSERT INTO services.service_provider_categories (provider_id, category_id, copy)
     SELECT $1, unnest($2::uuid[]), $3`,
    [providerId, categoryIds, copy],
  );
}

async function snapshot(
  tx: Queryable,
  providerId: string,
  profile: ProviderProfile,
  categoryIds: readonly string[],
): Promise<void> {
  await tx.query(
    `INSERT INTO services.service_provider_versions (provider_id, version, content)
     SELECT $1, COALESCE(MAX(version), 0) + 1, $2 FROM services.service_provider_versions
      WHERE provider_id = $1`,
    [providerId, JSON.stringify({ ...profile, categoryIds })],
  );
}

/**
 * The categories of the working copy whose licence rule is `required` and that have no licence
 * that counts. The rule is the column of the category row. A child category uses its own row. A
 * licence that staff checked as invalid, or that expired, does not count.
 */
async function categoriesWithoutLicence(tx: Queryable, providerId: string): Promise<string[]> {
  const { rows } = await tx.query(
    `SELECT c.name FROM services.service_provider_categories pc
       JOIN services.service_categories c ON c.id = pc.category_id
      WHERE pc.provider_id = $1 AND pc.copy = 'draft' AND c.licence_rule = 'required'
        AND NOT EXISTS (
          SELECT 1 FROM services.service_provider_credentials cr
           WHERE cr.provider_id = pc.provider_id AND cr.category_id = pc.category_id
             AND cr.kind = 'licence' AND cr.check_result IS DISTINCT FROM 'invalid'
             AND (cr.expires_on IS NULL OR cr.expires_on >= current_date))
      ORDER BY c.sort_order, c.name`,
    [providerId],
  );
  return (rows as { name: string }[]).map((r) => r.name);
}

/** The provider of one account, locked for the rest of the transaction. */
export async function lockByAccount(
  tx: Queryable,
  accountId: string,
): Promise<ProviderRow | undefined> {
  return (
    (
      await tx.query(
        `SELECT ${COLUMNS} FROM services.service_providers WHERE account_id = $1 FOR UPDATE`,
        [accountId],
      )
    ).rows as ProviderRow[]
  )[0];
}

/**
 * A change of the content that staff review. The version moves forward. An approved provider goes
 * back to `pending_review` with a new snapshot, and its approved copy stays public.
 */
export async function markChanged(tx: Queryable, row: ProviderRow): Promise<void> {
  const toReview = row.status === 'approved';
  await tx.query(
    `UPDATE services.service_providers
        SET status = $2, submitted_at = CASE WHEN $3 THEN now() ELSE submitted_at END,
            updated_at = ${NEXT_UPDATED_AT}
      WHERE id = $1`,
    [row.id, toReview ? 'pending_review' : row.status, toReview],
  );
  if (toReview) await snapshot(tx, row.id, row.draft, await currentCategoryIds(tx, row.id));
}

async function currentCategoryIds(tx: Queryable, providerId: string): Promise<string[]> {
  return (await categoriesOf(tx, providerId, 'draft')).map((c) => c.id);
}

export type CategoryProblem = { kind: 'unknown_category' } | { kind: 'closed_category' };

/** Unknown ids fail. A closed id fails unless the provider already holds it. */
async function checkCategories(
  tx: Queryable,
  wanted: readonly string[],
  held: readonly string[],
): Promise<CategoryProblem | null> {
  const { rows } = await tx.query(
    'SELECT id, open_for_providers FROM services.service_categories WHERE id = ANY($1::uuid[])',
    [wanted],
  );
  const found = new Map(
    (rows as { id: string; open_for_providers: boolean }[]).map((r) => [r.id, r]),
  );
  for (const id of wanted) {
    const row = found.get(id);
    if (!row) return { kind: 'unknown_category' };
    if (!row.open_for_providers && !held.includes(id)) return { kind: 'closed_category' };
  }
  return null;
}

export type SaveResult =
  | { kind: 'saved'; created: boolean; provider: OwnerProvider }
  | { kind: 'locked' }
  | CategoryProblem;

/**
 * Creates or edits the provider of one account. A provider in `pending_review` is locked (409).
 * An edit of an approved provider that changes the content sends it back to `pending_review`. The
 * approved copy stays public.
 */
export function saveProvider(
  db: Database,
  accountId: string,
  input: ProviderInput,
): Promise<SaveResult> {
  const [profile, categoryIds] = splitInput(input);
  return inTransaction(db, async (tx): Promise<SaveResult> => {
    const row = (
      (
        await tx.query(
          `SELECT ${COLUMNS} FROM services.service_providers WHERE account_id = $1 FOR UPDATE`,
          [accountId],
        )
      ).rows as ProviderRow[]
    )[0];
    const held = row ? await currentCategoryIds(tx, row.id) : [];
    const problem = await checkCategories(tx, categoryIds, held);
    if (problem) return problem;

    if (row === undefined) {
      const inserted = (
        (
          await tx.query(
            `INSERT INTO services.service_providers (account_id, draft) VALUES ($1, $2)
             RETURNING ${COLUMNS}`,
            [accountId, JSON.stringify(profile)],
          )
        ).rows as ProviderRow[]
      )[0] as ProviderRow;
      await setCategories(tx, inserted.id, 'draft', categoryIds);
      return { kind: 'saved', created: true, provider: await toOwnerProvider(tx, inserted) };
    }
    if (row.status === 'pending_review') return { kind: 'locked' };

    const changed = contentKey(row.draft, held) !== contentKey(profile, categoryIds);
    if (!changed) {
      return { kind: 'saved', created: false, provider: await toOwnerProvider(tx, row) };
    }
    const toReview = row.status === 'approved';
    const updated = (
      (
        await tx.query(
          `UPDATE services.service_providers
              SET draft = $2, status = $3,
                  submitted_at = CASE WHEN $4 THEN now() ELSE submitted_at END,
                  updated_at = ${NEXT_UPDATED_AT}
            WHERE id = $1 RETURNING ${COLUMNS}`,
          [row.id, JSON.stringify(profile), toReview ? 'pending_review' : row.status, toReview],
        )
      ).rows as ProviderRow[]
    )[0] as ProviderRow;
    await setCategories(tx, row.id, 'draft', categoryIds);
    if (toReview) await snapshot(tx, row.id, profile, categoryIds);
    return { kind: 'saved', created: false, provider: await toOwnerProvider(tx, updated) };
  });
}

export async function findProvider(
  db: Queryable,
  accountId: string,
): Promise<OwnerProvider | null> {
  const row = (
    (
      await db.query(`SELECT ${COLUMNS} FROM services.service_providers WHERE account_id = $1`, [
        accountId,
      ])
    ).rows as ProviderRow[]
  )[0];
  return row ? toOwnerProvider(db, row) : null;
}

export type SubmitResult =
  | { kind: 'submitted'; provider: OwnerProvider }
  | { kind: 'not_found' }
  | { kind: 'wrong_status' }
  | { kind: 'missing_licence'; categories: string[] };

/**
 * Sends a draft, rejected or unpublished provider to staff. A category whose licence rule is
 * `required` needs a licence of that category first.
 */
export function submitProvider(db: Database, accountId: string): Promise<SubmitResult> {
  return inTransaction(db, async (tx): Promise<SubmitResult> => {
    const row = (
      (
        await tx.query(
          `SELECT ${COLUMNS} FROM services.service_providers WHERE account_id = $1 FOR UPDATE`,
          [accountId],
        )
      ).rows as ProviderRow[]
    )[0];
    if (row === undefined) return { kind: 'not_found' };
    if (!['draft', 'rejected', 'unpublished'].includes(row.status)) return { kind: 'wrong_status' };
    const missing = await categoriesWithoutLicence(tx, row.id);
    if (missing.length > 0) return { kind: 'missing_licence', categories: missing };
    const updated = (
      (
        await tx.query(
          `UPDATE services.service_providers
              SET status = 'pending_review', submitted_at = now(), updated_at = ${NEXT_UPDATED_AT}
            WHERE id = $1 RETURNING ${COLUMNS}`,
          [row.id],
        )
      ).rows as ProviderRow[]
    )[0] as ProviderRow;
    await snapshot(tx, row.id, row.draft, await currentCategoryIds(tx, row.id));
    return { kind: 'submitted', provider: await toOwnerProvider(tx, updated) };
  });
}

/**
 * Makes the working copy the approved and public copy. The staff approval calls it inside its own
 * transaction. The owner has no route to it.
 */
export async function publishApproved(tx: Queryable, providerId: string): Promise<void> {
  await tx.query(
    `UPDATE services.service_providers
        SET published = draft, is_public = true, status = 'approved', staff_reason = NULL,
            updated_at = ${NEXT_UPDATED_AT}
      WHERE id = $1 AND status = 'pending_review'`,
    [providerId],
  );
  await setCategories(tx, providerId, 'published', await currentCategoryIds(tx, providerId));
}
