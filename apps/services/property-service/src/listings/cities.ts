import {
  type CitiesRequest,
  type CitiesResponse,
  citiesResponseSchema,
  DEFAULT_STATUS_FILTER,
} from '@cribstop/property-contracts';
import { collapseCondition, DISABLE_JIT_SQL, LISTINGS_SUBJECT } from './collapse';
import { LISTING_VISIBILITY_SQL } from './columns';
import type { ReadPool } from './repository';
import { visibleListingTypesFor } from './sold-gate';

/**
 * #1264. The cities of some states, by listing count.
 *
 * Reads `listings` directly, as the neighborhoods read does, from `idx_listings_live_cards`
 * (migration 076). The filter is the one of `GET /listings` with the default status: visibility, listing
 * type, status, state and the #716 collapse. So a city count equals the `total` of a default search of
 * that city. A sold listing never counts, because `visibleListingTypesFor` leaves it out unless the
 * type is `sold`.
 *
 * A city groups on `lower(city)`. The name shown is the spelling of the most listings, with the
 * spelling itself as the tie break.
 */

interface CityDbRow {
  city: string | null;
  state: string | null;
  count: number | null;
  total: number;
}

export async function getCities(pool: ReadPool, request: CitiesRequest): Promise<CitiesResponse> {
  const params: unknown[] = [];
  const bind = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  const types = bind([...visibleListingTypesFor(request.listingType)]);
  // A sold search skips the default status filter, as `GET /listings` does (search-query.ts).
  const status =
    request.listingType === 'sold'
      ? ''
      : `AND v.consumer_status = ANY(${bind([...DEFAULT_STATUS_FILTER])})`;
  const states = bind(request.state.map((state) => state.toLowerCase()));
  const minCount = bind(request.minCount);
  const limit = bind(request.limit);
  const offset = bind(request.offset);

  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query(DISABLE_JIT_SQL);
    const result = await client.query<CityDbRow>(
      `WITH spelled AS (
         SELECT lower(v.state) AS state_key, lower(v.city) AS city_key, v.city AS spelling,
                count(*)::int AS spelling_count
           FROM listings v
          WHERE ${LISTING_VISIBILITY_SQL.replace(/\bl\./g, 'v.')}
            AND v.listing_type = ANY(${types})
            ${status}
            AND lower(v.state) = ANY(${states})
            AND v.city IS NOT NULL
            AND ${collapseCondition(LISTINGS_SUBJECT)}
          GROUP BY 1, 2, 3
       ),
       grouped AS (
         SELECT state_key, city_key, sum(spelling_count)::int AS city_count,
                (array_agg(spelling ORDER BY spelling_count DESC, spelling))[1] AS city
           FROM spelled
          GROUP BY state_key, city_key
       ),
       matching AS (SELECT * FROM grouped WHERE city_count >= ${minCount}),
       page AS (
         SELECT * FROM matching
          ORDER BY city_count DESC, lower(city), state_key
          LIMIT ${limit} OFFSET ${offset}
       )
       SELECT (SELECT count(*)::int FROM matching) AS total,
              upper(page.state_key) AS state, page.city AS city, page.city_count AS count
         FROM (SELECT 1) one
         LEFT JOIN page ON true
        ORDER BY page.city_count DESC NULLS LAST, lower(page.city), page.state_key`,
      params,
    );
    await client.query('COMMIT');
    return citiesResponseSchema.parse({
      cities: result.rows
        .filter((row) => row.city !== null)
        .map((row) => ({ city: row.city, state: row.state, count: row.count })),
      total: result.rows[0]?.total ?? 0,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
