import { CURRENCY, type SearchPage, type SearchQuery } from '@services/contracts';
import { SEARCH_ORDER } from '@services/contracts';
import type { Queryable } from '../shared/db';
import { LOWEST_PRICE, VISIBLE } from './visible';

interface Cursor {
  d: string;
  k: string;
  i: string;
}

const encode = (c: Cursor): string => Buffer.from(JSON.stringify(c)).toString('base64url');

/** A cursor that does not decode to the three fields is refused. */
export function decodeCursor(raw: string): Cursor | null {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    const ok =
      /^\d{4}-\d{2}-\d{2}$/.test(c.d) && /^[0-9a-f]{32}$/.test(c.k) && /^[0-9a-f-]{36}$/.test(c.i);
    return ok ? c : null;
  } catch {
    return null;
  }
}

/** The place and, for a neighborhood, the city that contains it. */
export const placesOf = (key: string): string[] => {
  const parts = key.split('|');
  return parts.length === 3 ? [key, parts.slice(0, 2).join('|')] : [key];
};

interface Row {
  id: string;
  title: string;
  place_mode: SearchPage['services'][number]['placeMode'];
  slug: string;
  name: string;
  settlement_service: boolean;
  provider_name: string;
  price_type: SearchPage['services'][number]['lowestPrice']['priceType'];
  amount_cents: string | null;
  k: string;
}

/**
 * One page of public services. Two queries for any page: the category with its children, then the
 * page. A parent category also returns its children. Order and rules: see `SEARCH_ORDER` and `VISIBLE`.
 */
export async function searchServices(
  db: Queryable,
  query: SearchQuery,
  cursor: Cursor | null,
  today: string,
): Promise<SearchPage | null> {
  const cats = (
    await db.query(
      `SELECT id FROM services.service_categories
        WHERE slug = $1 OR parent_id = (SELECT id FROM services.service_categories WHERE slug = $1)`,
      [query.category],
    )
  ).rows as { id: string }[];
  if (cats.length === 0) return null;

  const day = cursor?.d ?? today;
  const { rows } = await db.query(
    `SELECT l.id, l.published->>'title' AS title, l.published->>'placeMode' AS place_mode,
            c.slug, c.name, c.settlement_service, p.published->>'businessName' AS provider_name,
            lp.price_type, lp.amount_cents, md5(l.id::text || $3::text) AS k
       FROM services.service_listings l
       JOIN services.service_providers p ON p.id = l.provider_id
       JOIN services.service_categories c ON c.id = l.category_id
       CROSS JOIN LATERAL (${LOWEST_PRICE}) lp
      WHERE l.category_id = ANY($1::uuid[]) AND ${VISIBLE}
        AND (p.published->'servicePlaces') ?| $2::text[]
        AND ($4::text IS NULL OR EXISTS (
              SELECT 1 FROM services.service_offerings f
               WHERE f.listing_id = l.id AND f.copy = 'published' AND f.price_type = $4))
        AND ($5::text IS NULL OR (md5(l.id::text || $3::text), l.id::text) > ($5::text, $6::text))
      ORDER BY k, l.id
      LIMIT $7`,
    [
      cats.map((c) => c.id),
      placesOf(query.place),
      day,
      query.priceType ?? null,
      cursor?.k ?? null,
      cursor?.i ?? null,
      query.limit + 1,
    ],
  );
  const page = (rows as Row[]).slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    order: SEARCH_ORDER,
    services: page.map((r) => ({
      id: r.id,
      title: r.title,
      category: { slug: r.slug, name: r.name, settlementService: r.settlement_service },
      providerName: r.provider_name,
      lowestPrice: {
        priceType: r.price_type,
        amountCents: r.amount_cents === null ? null : Number(r.amount_cents),
        currency: CURRENCY,
      },
      placeMode: r.place_mode,
    })),
    nextCursor:
      rows.length > query.limit && last ? encode({ d: day, k: last.k, i: last.id }) : null,
  };
}
