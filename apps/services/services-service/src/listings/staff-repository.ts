import type { StaffDecision, StaffListing } from '@services/contracts';
import {
  applyNegative,
  audit,
  breaks,
  type DecisionProblem,
  VALID_LICENCE,
} from '../providers/decision';
import { type Database, inTransaction, type Queryable } from '../shared/db';
import {
  LISTING_COLUMNS,
  type ListingRow,
  offeringsOf,
  publishListing,
  toOwnerListing,
} from './repository';

interface StaffRow extends ListingRow {
  account_id: string;
  provider_public: boolean;
  business_name: string;
  category_name: string;
  licence_rule: StaffListing['licenceRule'];
}

const STAFF_SELECT = `SELECT ${LISTING_COLUMNS.split(', ')
  .map((c) => `l.${c}`)
  .join(', ')},
       p.account_id, p.is_public AS provider_public, p.draft->>'businessName' AS business_name,
       c.name AS category_name, c.licence_rule
  FROM services.service_listings l
  JOIN services.service_providers p ON p.id = l.provider_id
  JOIN services.service_categories c ON c.id = l.category_id`;

/** The services that wait for staff, oldest first. */
export async function listPendingListings(db: Queryable): Promise<
  {
    id: string;
    title: string;
    businessName: string;
    categoryName: string;
    submittedAt: string;
    waitingSeconds: number;
  }[]
> {
  const { rows } = await db.query(
    `SELECT l.id, l.draft->>'title' AS title, p.draft->>'businessName' AS business_name,
            c.name AS category_name, l.submitted_at,
            floor(extract(epoch FROM now() - l.submitted_at))::int AS waiting
       FROM services.service_listings l
       JOIN services.service_providers p ON p.id = l.provider_id
       JOIN services.service_categories c ON c.id = l.category_id
      WHERE l.status = 'pending_review' ORDER BY l.submitted_at, l.id LIMIT 100`,
  );
  return (
    rows as {
      id: string;
      title: string;
      business_name: string;
      category_name: string;
      submitted_at: Date;
      waiting: number;
    }[]
  ).map((r) => ({
    id: r.id,
    title: r.title,
    businessName: r.business_name,
    categoryName: r.category_name,
    submittedAt: r.submitted_at.toISOString(),
    waitingSeconds: Math.max(0, r.waiting),
  }));
}

export async function findListingForStaff(db: Queryable, id: string): Promise<StaffListing | null> {
  const row = ((await db.query(`${STAFF_SELECT} WHERE l.id = $1`, [id])).rows as StaffRow[])[0];
  if (!row) return null;
  const approved = row.published
    ? { ...row.published, offerings: await offeringsOf(db, row.id, 'published') }
    : null;
  return {
    ...(await toOwnerListing(db, row)),
    providerId: row.provider_id,
    accountId: row.account_id,
    businessName: row.business_name,
    categoryName: row.category_name,
    licenceRule: row.licence_rule,
    approved,
  };
}

export type ListingDecisionResult =
  | { kind: 'done'; listing: StaffListing }
  | { kind: DecisionProblem | 'provider_not_approved' | 'category_not_approved' }
  | { kind: 'unchecked_licence'; category: string };

/**
 * One decision on a service. The provider row is locked first and the service second, as in the
 * owner routes. A second decision at the same time sees the new status.
 */
export function decideListing(
  db: Database,
  staffAccountId: string,
  listingId: string,
  action: StaffDecision,
  version: string,
  reason?: string,
): Promise<ListingDecisionResult> {
  return inTransaction(db, async (tx): Promise<ListingDecisionResult> => {
    const owner = (
      (
        await tx.query('SELECT provider_id FROM services.service_listings WHERE id = $1', [
          listingId,
        ])
      ).rows as { provider_id: string }[]
    )[0];
    if (!owner) return { kind: 'not_found' };
    await tx.query('SELECT 1 FROM services.service_providers WHERE id = $1 FOR UPDATE', [
      owner.provider_id,
    ]);
    const row = (
      (await tx.query(`${STAFF_SELECT} WHERE l.id = $1 FOR UPDATE OF l`, [listingId]))
        .rows as StaffRow[]
    )[0];
    if (!row) return { kind: 'not_found' };
    const problem = breaks(
      {
        ownerAccountId: row.account_id,
        updatedAt: row.updated_at,
        allowed: action === 'unpublish' ? row.is_public : row.status === 'pending_review',
      },
      staffAccountId,
      version,
    );
    if (problem) return { kind: problem };

    if (action === 'approve') {
      if (!row.provider_public) return { kind: 'provider_not_approved' };
      const held = await tx.query(
        `SELECT 1 FROM services.service_provider_categories
          WHERE provider_id = $1 AND category_id = $2 AND copy = 'published'`,
        [row.provider_id, row.category_id],
      );
      if (held.rows.length === 0) return { kind: 'category_not_approved' };
      if (row.licence_rule === 'required') {
        const licence = await tx.query(
          `SELECT 1 FROM services.service_provider_credentials cr
            WHERE cr.provider_id = $1 AND cr.category_id = $2 AND ${VALID_LICENCE}`,
          [row.provider_id, row.category_id],
        );
        if (licence.rows.length === 0) {
          return { kind: 'unchecked_licence', category: row.category_name };
        }
      }
      await publishListing(tx, row.id);
    } else {
      await applyNegative(tx, 'service_listings', row.id, action, reason ?? '');
    }
    await audit(tx, {
      providerId: row.provider_id,
      listingId: row.id,
      actor: staffAccountId,
      action,
      detail: reason ? { reason } : {},
    });
    return { kind: 'done', listing: (await findListingForStaff(tx, row.id)) as StaffListing };
  });
}
