import { CURRENCY, type PublicService } from '@services/contracts';
import { type Database, inTransaction, type Queryable } from '../shared/db';
import { lowestPrice, VISIBLE } from './visible';

const OTHER_SERVICES_MAX = 20;

type PriceType = PublicService['otherServices'][number]['lowestPrice']['priceType'];

interface ServiceRow {
  provider_id: string;
  category_id: string;
  listing: {
    title: string;
    description: string;
    expertise: string;
    placeMode: PublicService['placeMode'];
  };
  provider: {
    businessName: string;
    about: string;
    yearsInBusiness?: number;
    languages?: string[];
    servicePlaces: string[];
  };
  slug: string;
  name: string;
  settlement_service: boolean;
}

interface OfferingRow {
  name: string;
  description: string;
  included: string[];
  duration_minutes: number | null;
  price_type: PriceType;
  amount_cents: string | null;
}
interface CredentialRow {
  kind: PublicService['provider']['credentials'][number]['kind'];
  type: string;
  state: string | null;
  expires_on: string | null;
  checked_at: Date;
  check_register: string | null;
}
interface OtherRow {
  id: string;
  title: string;
  price_type: PriceType;
  amount_cents: string | null;
}

/**
 * One public service, or null when it is hidden for any reason of `VISIBLE`. Four queries for any
 * service. The credential number and every id of the provider stay in the database.
 */
export function readService(db: Database, id: string): Promise<PublicService | null> {
  // One snapshot: an approval between the queries cannot mix old text with new offerings.
  return inTransaction(
    db,
    (client) => readIn(client, id),
    'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
  );
}

async function readIn(db: Queryable, id: string): Promise<PublicService | null> {
  const found = (
    await db.query(
      `SELECT l.provider_id, l.category_id, l.published AS listing, p.published AS provider,
              c.slug, c.name, c.settlement_service
         FROM services.service_listings l
         JOIN services.service_providers p ON p.id = l.provider_id
         JOIN services.service_categories c ON c.id = l.category_id
        WHERE l.id = $1 AND ${VISIBLE}`,
      [id],
    )
  ).rows as ServiceRow[];
  const row = found[0];
  if (!row) return null;

  const offerings = await db.query(
    `SELECT name, description, included, duration_minutes, price_type, amount_cents
         FROM services.service_offerings
        WHERE listing_id = $1 AND copy = 'published' ORDER BY position`,
    [id],
  );
  const credentials = await db.query(
    `SELECT cr.kind, cr.type, cr.state, to_char(cr.expires_on, 'YYYY-MM-DD') AS expires_on,
              cr.checked_at, cr.check_register
         FROM services.service_provider_credentials cr
        WHERE cr.provider_id = $1 AND cr.category_id = $2 AND cr.check_result = 'valid'
          AND (cr.expires_on IS NULL OR cr.expires_on >= current_date)
        ORDER BY cr.kind, cr.type, cr.id`,
    [row.provider_id, row.category_id],
  );
  const others = await db.query(
    `SELECT l.id, l.published->>'title' AS title, lp.price_type, lp.amount_cents
         FROM services.service_listings l
         JOIN services.service_providers p ON p.id = l.provider_id
         JOIN services.service_categories c ON c.id = l.category_id
         CROSS JOIN LATERAL (${lowestPrice()}) lp
        WHERE l.provider_id = $1 AND l.id <> $2 AND ${VISIBLE}
        ORDER BY l.created_at, l.id LIMIT ${OTHER_SERVICES_MAX}`,
    [row.provider_id, id],
  );

  return {
    id,
    title: row.listing.title,
    description: row.listing.description,
    expertise: row.listing.expertise,
    placeMode: row.listing.placeMode,
    category: { slug: row.slug, name: row.name, settlementService: row.settlement_service },
    offerings: (offerings.rows as OfferingRow[]).map((o) => ({
      name: o.name,
      description: o.description,
      included: o.included,
      durationMinutes: o.duration_minutes,
      priceType: o.price_type,
      amountCents: o.amount_cents === null ? null : Number(o.amount_cents),
      currency: CURRENCY,
    })),
    provider: {
      businessName: row.provider.businessName,
      about: row.provider.about,
      yearsInBusiness: row.provider.yearsInBusiness ?? null,
      languages: row.provider.languages ?? [],
      servicePlaces: row.provider.servicePlaces,
      credentials: (credentials.rows as CredentialRow[]).map((c) => ({
        kind: c.kind,
        type: c.type,
        state: c.state,
        expiresOn: c.expires_on,
        checkedAt: c.checked_at.toISOString(),
        checkRegister: c.check_register,
      })),
    },
    otherServices: (others.rows as OtherRow[]).map((o) => ({
      id: o.id,
      title: o.title,
      lowestPrice: {
        priceType: o.price_type,
        amountCents: o.amount_cents === null ? null : Number(o.amount_cents),
        currency: CURRENCY,
      },
    })),
  };
}
