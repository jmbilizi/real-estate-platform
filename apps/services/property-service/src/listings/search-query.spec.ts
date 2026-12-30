import { searchRequestSchema } from '@cribstop/property-contracts';
import { collapseCondition } from './collapse';
import { buildSearchQuery, SORT_ORDERS } from './search-query';

/**
 * The filters only. The collapse (#716) is a fixed clause of its own, tested in collapse.spec.ts. It
 * holds COALESCE for its ordering, which the filter assertions below must not see.
 */
const build = (query: Record<string, unknown> = {}): ReturnType<typeof buildSearchQuery> => {
  const plan = buildSearchQuery(searchRequestSchema.parse(query));
  return { ...plan, where: plan.where.replace(collapseCondition(), 'TRUE') };
};

describe('buildSearchQuery', () => {
  it('matches any of the requested property types', () => {
    const { where, params } = build({ propertyType: 'Townhome,Single Family' });
    expect(where).toContain('v.property_type = ANY(');
    expect(params).toContainEqual(['Townhome', 'Single Family']);
    expect(build().where).not.toContain('v.property_type');
  });

  it('defaults to the shopping surface: sale + rent, no sold', () => {
    const { where, params } = build();
    expect(where).toContain('v.listing_type = ANY(');
    expect(params).toContainEqual(['sale', 'rent']);
  });

  it('defaults to Active + Coming Soon status, matching Zillow/Homes.com (#347)', () => {
    const { where, params } = build();
    expect(where).toContain('v.status = ANY(');
    expect(params).toContainEqual(['Active', 'Coming Soon']);
  });

  it('narrows to the requested statuses, including Under Contract as Pending', () => {
    const { where, params } = build({ status: 'Pending' });
    expect(where).toContain('v.status = ANY(');
    expect(params).toContainEqual(['Pending']);
  });

  it('never ANDs the default Active/Coming Soon status into an untouched sold search', () => {
    // A sold listing's `v.status` can only ever be `Sold` (generated column, migration
    // 1785801600003), and `Sold` is not a value the status filter accepts. ANDing the contract's
    // default status filter into `listingType=sold` would zero the Sold tab permanently.
    const { where } = build({ listingType: 'sold' });
    expect(where).not.toContain('v.status = ANY(');
  });

  it('still applies an explicit status alongside listingType=sold, rather than dropping it', () => {
    // A caller who asks for Sold AND Pending gets what they asked for: a query that correctly
    // matches nothing, not a silently unfiltered sold search.
    const { where, params } = build({ listingType: 'sold', status: 'Pending' });
    expect(where).toContain('v.status = ANY(');
    expect(params).toContainEqual(['Pending']);
  });

  it('gives every sort an id tiebreaker so paging is a total order', () => {
    for (const order of Object.values(SORT_ORDERS)) {
      expect(order).toMatch(/v\.id (ASC|DESC)$/);
    }
  });

  it('specifies recommended exactly, with no per-user signal', () => {
    expect(SORT_ORDERS.recommended).toBe('v.featured DESC, v.last_updated DESC, v.id DESC');
  });

  it('never substitutes zero for a land parcel’s null beds/baths/sqft', () => {
    const { where } = build({ beds: '2', baths: '1.5', minSqft: '900' });
    expect(where).not.toMatch(/coalesce/i);
    expect(where).toContain('v.beds >= ');
  });

  it('filters street and free-text against the masked address, never street_line', () => {
    const { where } = build({ street: 'King', query: 'King' });
    expect(where).toContain('lower(v.address)');
    expect(where).not.toContain('street_line');
  });

  it('never searches the description', () => {
    expect(build({ query: 'quiet block' }).where).not.toContain('description');
  });

  it('ANDs query with zip instead of dropping one of them', () => {
    // filters.ts suppresses `query` when zip/street is set; the AC requires the API to apply
    // exactly what it was asked.
    const { where } = build({ zip: '22314', query: 'King' });
    expect(where).toContain('starts_with(v.zip');
    expect(where).toContain('lower(v.title)');
  });

  // Regression: the free-text group was originally spliced in unparenthesised. Because `AND` binds
  // tighter than `OR`, the emitted predicate reassociated to
  // `(listing_type AND zip AND title_match) OR address_match OR city_match OR ...`, so every OR
  // branch after the first bypassed EVERY other filter — including the sold gate, which means a
  // free-text search returned sold listings under `listingType=all`. The two assertions below are
  // deliberately structural rather than string-contains: the previous test above passed against the
  // broken output, because both substrings were present either way.
  it('parenthesises the free-text disjunction so it cannot escape the AND chain', () => {
    const { where } = build({ zip: '22314', query: 'King' });

    expect(where).toMatch(/AND \(strpos\(lower\(v\.title\)/);
    expect(where).toMatch(/strpos\(lower\(v\.zip\), lower\(\$\d+\)\) > 0\)/);
  });

  it('splits the scope into the text match and the other filters, and loses neither (#1065)', () => {
    const { scope, filters, text } = build({ query: 'King', street: 'Oak', beds: '2' });
    expect(text).toMatch(/^strpos\(lower\(v\.address\)[^\n]+\n {2}AND \(strpos\([\s\S]+\)$/);
    expect(filters).toContain('v.listing_type = ANY(');
    expect(filters).toContain('v.beds >= ');
    expect(filters).not.toMatch(/strpos|v\.title|v\.address/);
    expect(scope).toBe(`${filters}\n  AND ${text}`);
    expect(build({ beds: '2' }).text).toBeNull();
  });

  it('matches a street suffix as a pattern on the masked columns only (#1070)', () => {
    const { text, params } = build({ query: 'Main Street', street: 'Oak Ave' });
    expect(text).toContain("regexp_like(v.address, $3, 'i')");
    expect(text).toMatch(/\(regexp_like\(v\.title, [\s\S]+regexp_like\(v\.zip, \$4, 'i'\)\)$/);
    expect(text).not.toMatch(/strpos|street_line/);
    expect(params).toContain('Main (?:street|st)\\M\\.?');
    expect(params).toContain('Oak (?:avenue|ave|av)\\M\\.?');
  });

  it('never leaves a bare OR at the top level of the predicate', () => {
    // The invariant, stated once for every current and future condition: splitting on the top-level
    // AND separator must yield conditions that are each either OR-free or fully bracketed. Any new
    // disjunctive filter added to buildSearchQuery is caught here without a bespoke test.
    const { where } = build({
      zip: '22314',
      query: 'King',
      street: 'King',
      amenities: 'Pool,Garage',
      beds: '2',
      openHouse: 'true',
    });

    for (const condition of where.split('\n  AND ')) {
      const trimmed = condition.trim();
      if (/\bOR\b/.test(trimmed)) {
        expect(trimmed.startsWith('(')).toBe(true);
        expect(trimmed.endsWith(')')).toBe(true);
      }
    }
  });

  it('filters by city alone, case-insensitively and by exact match', () => {
    const { where, params } = build({ city: 'rockville' });
    expect(where).toContain('lower(v.city) = lower(');
    expect(params).toContainEqual('rockville');
  });

  it('filters by state alone, case-insensitively', () => {
    const { where, params } = build({ state: 'md' });
    expect(where).toContain('lower(v.state) = lower(');
    expect(params).toContainEqual('md');
  });

  it('ANDs city and state together', () => {
    const { where } = build({ city: 'Rockville', state: 'MD' });
    expect(where).toContain('lower(v.city) = lower(');
    expect(where).toContain('lower(v.state) = lower(');
  });

  it('ANDs city, state and free-text query together — none suppresses another', () => {
    const { where } = build({ city: 'Rockville', state: 'MD', query: 'pool' });
    expect(where).toContain('lower(v.city) = lower(');
    expect(where).toContain('lower(v.state) = lower(');
    expect(where).toContain('lower(v.title)');
  });

  it('requires every requested amenity, not any', () => {
    const { where, params } = build({ amenities: 'Pool,Garage' });
    expect(where).toContain('v.amenities @> ');
    expect(params).toContainEqual(['Pool', 'Garage']);
  });

  it('orders newly-listed by listed_at, nulls last, with an id tiebreaker (#391)', () => {
    expect(SORT_ORDERS['newly-listed']).toBe('v.listed_at DESC NULLS LAST, v.id DESC');
  });

  it('filters listedWithinDays with make_interval, so a listing with no listed_at never matches (#391)', () => {
    const { where, params } = build({ listedWithinDays: '7' });
    expect(where).toContain('v.listed_at >= now() - make_interval(days => ');
    expect(params).toContainEqual(7);
    expect(build().where).not.toContain('listed_at');
  });

  it('sorts and filters price on the view column, which is null for a suppressed price (#146)', () => {
    const { where } = build({ minPrice: '100000', maxPrice: '900000' });
    expect(where).toContain('v.price >=');
    expect(where).toContain('v.price <=');
    expect(SORT_ORDERS['price-asc']).toContain('v.price ASC NULLS LAST');
    expect(SORT_ORDERS['price-desc']).toContain('v.price DESC NULLS LAST');
    const all = [where, ...Object.values(SORT_ORDERS)].join(' ');
    expect(all).not.toContain('list_price');
  });

  it('restricts to price cuts only when priceReduced is true (#391)', () => {
    expect(build({ priceReduced: 'true' }).where).toContain('v.price_reduced');
    expect(build({ priceReduced: 'false' }).where).not.toContain('v.price_reduced');
    expect(build().where).not.toContain('v.price_reduced');
  });

  it('binds exactly one parameter per placeholder', () => {
    const { where, params } = build({ zip: '22314', beds: '3', amenities: 'Pool' });
    const placeholders = new Set(where.match(/\$\d+/g) ?? []);
    expect(placeholders.size).toBe(params.length);
  });

  it('filters by neighborhood alone, case-insensitively and by exact match', () => {
    const { where, params } = build({ neighborhood: 'capitol hill' });
    expect(where).toContain('lower(v.neighborhood) = lower(');
    expect(params).toContainEqual('capitol hill');
  });

  it('filters by office key with a bound parameter, and by no key for `unlisted` (#722)', () => {
    const keyed = build({ officeKey: '1234567' });
    expect(keyed.where).toContain('lo.office_key = $');
    expect(keyed.params).toContainEqual('1234567');

    const unlisted = build({ officeKey: 'unlisted' });
    expect(unlisted.where).toContain('lo.office_key IS NULL');
    expect(unlisted.params).not.toContainEqual('unlisted');

    expect(build().where).not.toContain('office_key');
  });

  it('rejects an office key that is not digits or `unlisted` (#722)', () => {
    expect(searchRequestSchema.safeParse({ officeKey: "1'; DROP TABLE listings" }).success).toBe(
      false,
    );
    expect(searchRequestSchema.safeParse({ officeKey: 'Real Broker' }).success).toBe(false);
  });

  it('does not fall back to city when neighborhood is unset', () => {
    expect(build({ city: 'Rockville' }).where).not.toContain('v.neighborhood');
  });

  it('filters by county alone, case-insensitively, against county_fips', () => {
    const { where, params } = build({ county: '11001' });
    expect(where).toContain('lower(v.county_fips) = lower(');
    expect(params).toContainEqual('11001');
  });

  it('ANDs a boundary polygon as ST_Intersects against v.geog', () => {
    const boundary = JSON.stringify({
      type: 'Polygon',
      coordinates: [
        [
          [-77.05, 38.89],
          [-77.04, 38.89],
          [-77.04, 38.9],
          [-77.05, 38.9],
          [-77.05, 38.89],
        ],
      ],
    });
    const { where, params } = build({ boundary });
    expect(where).toContain('ST_Intersects(v.geog, ST_GeomFromGeoJSON(');
    expect(params).toContainEqual(boundary);
  });

  it('ANDs neighborhood and boundary together — a neighborhood search can use both', () => {
    const boundary = JSON.stringify({
      type: 'Polygon',
      coordinates: [
        [
          [-77.05, 38.89],
          [-77.04, 38.89],
          [-77.04, 38.9],
          [-77.05, 38.9],
          [-77.05, 38.89],
        ],
      ],
    });
    const { where } = build({ neighborhood: 'Petworth', boundary });
    expect(where).toContain('lower(v.neighborhood) = lower(');
    expect(where).toContain('ST_Intersects(v.geog,');
  });

  describe('bounds (#558)', () => {
    const bounds = '-77.07,38.79,-77.03,38.83';

    it('adds no viewport condition when bounds is absent', () => {
      expect(build({ city: 'Alexandria' }).where).not.toContain('v.latitude');
    });

    it('ANDs the viewport with the place scope and every other filter', () => {
      const { where, params } = build({ city: 'Alexandria', state: 'VA', beds: '3', bounds });
      expect(where).toContain('lower(v.city) = lower(');
      expect(where).toContain('lower(v.state) = lower(');
      expect(where).toContain('v.beds >= ');
      expect(where).toMatch(/v\.latitude BETWEEN \$\d+ AND \$\d+/);
      expect(where).toMatch(/v\.longitude BETWEEN \$\d+ AND \$\d+/);
      expect(params).toEqual(expect.arrayContaining([38.79, 38.83, -77.07, -77.03]));
    });

    it('is the only area when no place is sent, so the viewport alone scopes the search', () => {
      const { where, params } = build({ bounds });
      expect(where).toMatch(/v\.latitude BETWEEN/);
      expect(where).not.toMatch(/v\.city|v\.state|v\.zip|v\.neighborhood|geog/);
      expect(params).toEqual(expect.arrayContaining([38.79, 38.83, -77.07, -77.03]));
    });

    it('reads the masked columns, so a withheld address never matches', () => {
      const { where } = build({ bounds });
      expect(where).not.toMatch(/street_line|l\.latitude|geog/);
    });

    it('binds exactly one parameter per placeholder', () => {
      const { where, params } = build({ city: 'Alexandria', bounds });
      const placeholders = new Set(where.match(/\$\d+/g));
      expect(placeholders.size).toBe(params.length);
    });
  });
});
