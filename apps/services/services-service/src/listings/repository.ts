import type {
  ListingContent,
  ListingInput,
  ListingStatus,
  Offering,
  OwnerListing,
  OwnerListingList,
} from '@services/contracts';
import { CURRENCY, LISTINGS_MAX } from '@services/contracts';
import { type Database, inTransaction, type Queryable } from '../shared/db';
import { lockByAccount, NEXT_UPDATED_AT } from '../providers/repository';

/** The text of one copy. The offerings are rows of their own table. */
export type ListingText = Omit<ListingContent, 'offerings'>;

export interface ListingRow {
  id: string;
  provider_id: string;
  category_id: string;
  status: ListingStatus;
  draft: ListingText;
  published: ListingText | null;
  is_public: boolean;
  staff_reason: string | null;
  submitted_at: Date | null;
  updated_at: Date;
}

export const LISTING_COLUMNS =
  'id, provider_id, category_id, status, draft, published, is_public, staff_reason, submitted_at, updated_at';

export type OfferingCopy = 'draft' | 'published';
type OfferingView = OwnerListing['content']['offerings'][number];

interface OfferingRow {
  name: string;
  description: string;
  included: string[];
  duration_minutes: number | null;
  price_type: OfferingView['priceType'];
  amount_cents: string | null;
}

export async function offeringsOf(
  db: Queryable,
  listingId: string,
  copy: OfferingCopy,
): Promise<OfferingView[]> {
  const { rows } = await db.query(
    `SELECT name, description, included, duration_minutes, price_type, amount_cents
       FROM services.service_offerings WHERE listing_id = $1 AND copy = $2 ORDER BY position`,
    [listingId, copy],
  );
  return (rows as OfferingRow[]).map((r) => ({
    name: r.name,
    description: r.description,
    included: r.included,
    durationMinutes: r.duration_minutes,
    priceType: r.price_type,
    amountCents: r.amount_cents === null ? null : Number(r.amount_cents),
    currency: CURRENCY,
  }));
}

/** Public now: the provider is public and holds the category in its approved copy. */
export async function isLive(db: Queryable, listingId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT (l.is_public AND p.is_public AND EXISTS (
              SELECT 1 FROM services.service_provider_categories pc
               WHERE pc.provider_id = p.id AND pc.copy = 'published' AND pc.category_id = l.category_id
            )) AS live
       FROM services.service_listings l JOIN services.service_providers p ON p.id = l.provider_id
      WHERE l.id = $1`,
    [listingId],
  );
  return (rows[0] as { live: boolean } | undefined)?.live === true;
}

export async function toOwnerListing(db: Queryable, row: ListingRow): Promise<OwnerListing> {
  return {
    id: row.id,
    categoryId: row.category_id,
    status: row.status,
    content: { ...row.draft, offerings: await offeringsOf(db, row.id, 'draft') },
    staffReason: row.staff_reason,
    isPublic: row.is_public,
    live: await isLive(db, row.id),
    submittedAt: row.submitted_at ? row.submitted_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

const viewOf = (o: Offering): OfferingView => ({
  name: o.name,
  description: o.description,
  included: o.included,
  durationMinutes: o.durationMinutes ?? null,
  priceType: o.priceType,
  amountCents: o.amountCents ?? null,
  currency: CURRENCY,
});

/** The text fields only. The category is a column, and the offerings are rows. */
export const textOf = (c: ListingContent): ListingText => ({
  title: c.title,
  description: c.description,
  expertise: c.expertise,
  placeMode: c.placeMode,
});

export async function setOfferings(
  tx: Queryable,
  listingId: string,
  copy: OfferingCopy,
  offerings: readonly OfferingView[],
): Promise<void> {
  await tx.query('DELETE FROM services.service_offerings WHERE listing_id = $1 AND copy = $2', [
    listingId,
    copy,
  ]);
  for (const [position, o] of offerings.entries()) {
    await tx.query(
      `INSERT INTO services.service_offerings
         (listing_id, copy, position, name, description, included, duration_minutes, price_type, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        listingId,
        copy,
        position,
        o.name,
        o.description,
        JSON.stringify(o.included),
        o.durationMinutes,
        o.priceType,
        o.amountCents,
      ],
    );
  }
}

/** An offering of a `booking` category needs a duration. The model is the column of the category. */
async function missingDuration(
  tx: Queryable,
  categoryId: string,
  offerings: readonly Offering[],
): Promise<boolean> {
  const { rows } = await tx.query(
    'SELECT engagement_model FROM services.service_categories WHERE id = $1',
    [categoryId],
  );
  const model = (rows[0] as { engagement_model: string } | undefined)?.engagement_model;
  return model === 'booking' && offerings.some((o) => o.durationMinutes === undefined);
}

/** The provider holds the category in one copy of its profile. */
async function holdsCategory(
  tx: Queryable,
  providerId: string,
  categoryId: string,
  copy: OfferingCopy,
): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT 1 FROM services.service_provider_categories
      WHERE provider_id = $1 AND category_id = $2 AND copy = $3`,
    [providerId, categoryId, copy],
  );
  return rows.length > 0;
}

export type WriteResult =
  | { kind: 'saved'; listing: OwnerListing }
  | {
      kind:
        | 'no_provider'
        | 'not_found'
        | 'locked'
        | 'category_not_on_profile'
        | 'limit'
        | 'duration_required';
    };

export function createListing(
  db: Database,
  accountId: string,
  input: ListingInput,
): Promise<WriteResult> {
  return inTransaction(db, async (tx): Promise<WriteResult> => {
    const provider = await lockByAccount(tx, accountId);
    if (!provider) return { kind: 'no_provider' };
    if (!(await holdsCategory(tx, provider.id, input.categoryId, 'draft'))) {
      return { kind: 'category_not_on_profile' };
    }
    const count = await tx.query(
      'SELECT count(*)::int AS n FROM services.service_listings WHERE provider_id = $1',
      [provider.id],
    );
    if ((count.rows[0] as { n: number }).n >= LISTINGS_MAX) return { kind: 'limit' };
    if (await missingDuration(tx, input.categoryId, input.offerings)) {
      return { kind: 'duration_required' };
    }
    const row = (
      (
        await tx.query(
          `INSERT INTO services.service_listings (provider_id, category_id, draft)
           VALUES ($1, $2, $3) RETURNING ${LISTING_COLUMNS}`,
          [provider.id, input.categoryId, JSON.stringify(textOf(input))],
        )
      ).rows as ListingRow[]
    )[0] as ListingRow;
    await setOfferings(tx, row.id, 'draft', input.offerings.map(viewOf));
    return { kind: 'saved', listing: await toOwnerListing(tx, row) };
  });
}

export async function findListing(
  db: Queryable,
  accountId: string,
  id: string,
): Promise<OwnerListing | null> {
  const row = (
    (
      await db.query(
        `SELECT ${LISTING_COLUMNS.split(', ')
          .map((c) => `l.${c}`)
          .join(', ')}
           FROM services.service_listings l
           JOIN services.service_providers p ON p.id = l.provider_id
          WHERE l.id = $1 AND p.account_id = $2`,
        [id, accountId],
      )
    ).rows as ListingRow[]
  )[0];
  return row ? toOwnerListing(db, row) : null;
}

/** The fixed-order form of the reviewed content, because jsonb keeps its own key order. */
const contentKey = (text: ListingText, offerings: readonly OfferingView[]): string =>
  JSON.stringify([
    text.title,
    text.description,
    text.expertise,
    text.placeMode,
    offerings.map((o) => [
      o.name,
      o.description,
      o.included,
      o.durationMinutes,
      o.priceType,
      o.amountCents,
    ]),
  ]);

const QUALIFIED = LISTING_COLUMNS.split(', ')
  .map((c) => `l.${c}`)
  .join(', ');

/** The service of one account, locked. The id of another account's service finds nothing. */
async function lockListing(
  tx: Queryable,
  accountId: string,
  id: string,
): Promise<ListingRow | undefined> {
  return (
    (
      await tx.query(
        `SELECT ${QUALIFIED} FROM services.service_listings l
           JOIN services.service_providers p ON p.id = l.provider_id
          WHERE l.id = $1 AND p.account_id = $2 FOR UPDATE OF l`,
        [id, accountId],
      )
    ).rows as ListingRow[]
  )[0];
}

/**
 * Edits a service. `pending_review` is locked (409). A real change of an approved service sends it
 * back to `pending_review`, and its approved copy stays public. The same content changes nothing.
 */
export function saveListing(
  db: Database,
  accountId: string,
  id: string,
  content: ListingContent,
): Promise<WriteResult> {
  return inTransaction(db, async (tx): Promise<WriteResult> => {
    const row = await lockListing(tx, accountId, id);
    if (!row) return { kind: 'not_found' };
    if (row.status === 'pending_review') return { kind: 'locked' };
    if (await missingDuration(tx, row.category_id, content.offerings)) {
      return { kind: 'duration_required' };
    }
    const offerings = content.offerings.map(viewOf);
    const same =
      contentKey(row.draft, await offeringsOf(tx, row.id, 'draft')) ===
      contentKey(textOf(content), offerings);
    if (same) return { kind: 'saved', listing: await toOwnerListing(tx, row) };
    const toReview = row.status === 'approved';
    const updated = (
      (
        await tx.query(
          `UPDATE services.service_listings
              SET draft = $2, status = $3,
                  submitted_at = CASE WHEN $4 THEN now() ELSE submitted_at END,
                  updated_at = ${NEXT_UPDATED_AT}
            WHERE id = $1 RETURNING ${LISTING_COLUMNS}`,
          [
            row.id,
            JSON.stringify(textOf(content)),
            toReview ? 'pending_review' : row.status,
            toReview,
          ],
        )
      ).rows as ListingRow[]
    )[0] as ListingRow;
    await setOfferings(tx, row.id, 'draft', offerings);
    return { kind: 'saved', listing: await toOwnerListing(tx, updated) };
  });
}

export type TransitionResult =
  | { kind: 'done'; listing: OwnerListing }
  | {
      kind:
        | 'not_found'
        | 'locked'
        | 'wrong_status'
        | 'provider_not_approved'
        | 'category_not_approved';
    };

/**
 * Sends a draft, rejected or unpublished service to staff. Only an approved provider can submit,
 * and the category must be in the approved copy of the provider.
 */
export function submitListing(
  db: Database,
  accountId: string,
  id: string,
): Promise<TransitionResult> {
  return inTransaction(db, async (tx): Promise<TransitionResult> => {
    // The provider first, then the service: the order of every writer that locks both.
    const provider = await lockByAccount(tx, accountId);
    const row = provider ? await lockListing(tx, accountId, id) : undefined;
    if (!provider || !row) return { kind: 'not_found' };
    if (row.status === 'pending_review') return { kind: 'locked' };
    if (row.status === 'approved') return { kind: 'wrong_status' };
    if (!provider.is_public) return { kind: 'provider_not_approved' };
    if (!(await holdsCategory(tx, provider.id, row.category_id, 'published'))) {
      return { kind: 'category_not_approved' };
    }
    const updated = (
      (
        await tx.query(
          `UPDATE services.service_listings
              SET status = 'pending_review', submitted_at = now(), updated_at = ${NEXT_UPDATED_AT}
            WHERE id = $1 RETURNING ${LISTING_COLUMNS}`,
          [row.id],
        )
      ).rows as ListingRow[]
    )[0] as ListingRow;
    return { kind: 'done', listing: await toOwnerListing(tx, updated) };
  });
}

/** Closes an approved or rejected service. The owner submits it again to open it. */
export function closeListing(
  db: Database,
  accountId: string,
  id: string,
): Promise<TransitionResult> {
  return inTransaction(db, async (tx): Promise<TransitionResult> => {
    const row = await lockListing(tx, accountId, id);
    if (!row) return { kind: 'not_found' };
    if (row.status === 'pending_review') return { kind: 'locked' };
    if (row.status !== 'approved' && row.status !== 'rejected') return { kind: 'wrong_status' };
    const updated = (
      (
        await tx.query(
          `UPDATE services.service_listings
              SET status = 'unpublished', is_public = false, staff_reason = NULL,
                  updated_at = ${NEXT_UPDATED_AT}
            WHERE id = $1 RETURNING ${LISTING_COLUMNS}`,
          [row.id],
        )
      ).rows as ListingRow[]
    )[0] as ListingRow;
    return { kind: 'done', listing: await toOwnerListing(tx, updated) };
  });
}

/** A new draft with the working copy of another service. It counts toward the limit. */
export function copyListing(db: Database, accountId: string, id: string): Promise<WriteResult> {
  return inTransaction(db, async (tx): Promise<WriteResult> => {
    const provider = await lockByAccount(tx, accountId);
    if (!provider) return { kind: 'no_provider' };
    const row = await lockListing(tx, accountId, id);
    if (!row) return { kind: 'not_found' };
    if (!(await holdsCategory(tx, provider.id, row.category_id, 'draft'))) {
      return { kind: 'category_not_on_profile' };
    }
    const count = await tx.query(
      'SELECT count(*)::int AS n FROM services.service_listings WHERE provider_id = $1',
      [provider.id],
    );
    if ((count.rows[0] as { n: number }).n >= LISTINGS_MAX) return { kind: 'limit' };
    const copy = (
      (
        await tx.query(
          `INSERT INTO services.service_listings (provider_id, category_id, draft)
           VALUES ($1, $2, $3) RETURNING ${LISTING_COLUMNS}`,
          [row.provider_id, row.category_id, JSON.stringify(row.draft)],
        )
      ).rows as ListingRow[]
    )[0] as ListingRow;
    await setOfferings(tx, copy.id, 'draft', await offeringsOf(tx, row.id, 'draft'));
    return { kind: 'saved', listing: await toOwnerListing(tx, copy) };
  });
}

export async function listListings(
  db: Queryable,
  accountId: string,
): Promise<OwnerListingList['listings']> {
  const { rows } = await db.query(
    `SELECT l.id, l.category_id, l.draft->>'title' AS title, l.status, l.updated_at,
            (l.is_public AND p.is_public AND EXISTS (
               SELECT 1 FROM services.service_provider_categories pc
                WHERE pc.provider_id = p.id AND pc.copy = 'published'
                  AND pc.category_id = l.category_id)) AS live
       FROM services.service_listings l
       JOIN services.service_providers p ON p.id = l.provider_id
      WHERE p.account_id = $1 ORDER BY l.created_at, l.id`,
    [accountId],
  );
  return (
    rows as {
      id: string;
      category_id: string;
      title: string;
      status: ListingStatus;
      updated_at: Date;
      live: boolean;
    }[]
  ).map((r) => ({
    id: r.id,
    categoryId: r.category_id,
    title: r.title,
    status: r.status,
    live: r.live,
    updatedAt: r.updated_at.toISOString(),
  }));
}

/**
 * Makes the working copy and its offerings the approved and public copy. The staff approval calls
 * it inside its own transaction. The owner has no route to it.
 */
export async function publishListing(tx: Queryable, listingId: string): Promise<boolean> {
  const done = await tx.query(
    `UPDATE services.service_listings
        SET published = draft, is_public = true, status = 'approved', staff_reason = NULL,
            updated_at = ${NEXT_UPDATED_AT}
      WHERE id = $1 AND status = 'pending_review' RETURNING id`,
    [listingId],
  );
  if (done.rows.length === 0) return false;
  await setOfferings(tx, listingId, 'published', await offeringsOf(tx, listingId, 'draft'));
  return true;
}
