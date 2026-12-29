import { searchRequestSchema } from '@cribstop/property-contracts';
import { collapseCondition, LIVE_STATUSES, sameHomeConditions, VIEW_SUBJECT } from './collapse';
import { COUNT_COLUMNS, COUNT_SOURCE_SQL, countSource, TEXT_VIEW_SQL } from './count-source';
import { LISTING_VISIBILITY_SQL } from './columns';
import { getListingsMeta, type ReadPool, searchListings } from './repository';
import { buildSearchQuery } from './search-query';

/** One request per filter the count may carry. */
const LIGHT_FILTERS: Record<string, string>[] = [
  {},
  { listingType: 'sale', city: 'Bethesda', state: 'MD' },
  { listingType: 'sold' },
  { propertyType: 'Townhome,Single Family' },
  { status: 'Pending' },
  { zip: '20814' },
  { minPrice: '100000', maxPrice: '900000' },
  { beds: '2', baths: '2', minSqft: '900' },
  { neighborhood: 'Kensington' },
  { county: '24031' },
  { openHouse: 'true' },
  { newConstruction: 'true' },
  { waterfront: 'true', petFriendly: 'true' },
  { amenities: 'Waterfront,Pool' },
  { listedWithinDays: '7' },
  { priceReduced: 'true' },
  { officeKey: 'unlisted' },
];

const columnNames = new Set(COUNT_COLUMNS.map((column) => column.name));

function viewColumnsRead(where: string): string[] {
  return [...where.matchAll(/\bv\.([a-z_][a-z0-9_]*)/g)].map((match) => match[1] ?? '');
}

/** A pool whose client answers the count with 7 and every other statement with no rows. */
function fakePool(calls: { text: string; values?: unknown[] }[]): ReadPool {
  const client = {
    query: (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      if (/count\(\*\)::int AS total/i.test(text)) return Promise.resolve({ rows: [{ total: 7 }] });
      if (/listing_count/.test(text)) {
        return Promise.resolve({
          rows: [{ data_updated_at: null, sources: [], listing_count: 0, last_synced_at: null }],
        });
      }
      return Promise.resolve({ rows: [] });
    },
    release: () => undefined,
  };
  return { query: client.query, connect: () => Promise.resolve(client) } as unknown as ReadPool;
}

describe('the count source (#1050)', () => {
  it.each(LIGHT_FILTERS.map((query) => [JSON.stringify(query), query] as const))(
    'carries every column the WHERE reads for %s',
    (_label, query) => {
      const request = searchRequestSchema.parse(query);
      const { where } = buildSearchQuery(request);
      const missing = viewColumnsRead(where).filter((name) => !columnNames.has(name));
      expect(missing).toEqual([]);
      expect(countSource(request)).toBe(COUNT_SOURCE_SQL);
    },
  );

  it('carries every column the viewport filter reads', () => {
    const request = searchRequestSchema.parse({
      bounds: '38.9,-77.2,39.1,-77.0',
    });
    const { where } = buildSearchQuery(request);
    expect(viewColumnsRead(where).filter((name) => !columnNames.has(name))).toEqual([]);
  });

  it.each([{ boundary: '{"type":"Polygon","coordinates":[[[0,0],[0,1],[1,1],[0,0]]]}' }])(
    'counts through the view when the request carries %j',
    (query) => {
      expect(countSource(searchRequestSchema.parse(query))).toBe('listing_search_v v');
    },
  );

  it('reads only listings, with the view row rule, and no join', () => {
    expect(COUNT_SOURCE_SQL).toContain('FROM listings l');
    expect(COUNT_SOURCE_SQL).toContain(LISTING_VISIBILITY_SQL.trim());
    expect(COUNT_SOURCE_SQL).not.toMatch(/\bJOIN\b/i);
    expect(COUNT_SOURCE_SQL).not.toContain('listing_search_v');
  });

  it('keeps the collapse condition in the count WHERE', () => {
    expect(buildSearchQuery(searchRequestSchema.parse({})).where).toContain(collapseCondition());
  });

  it('counts the scope, then the collapse, with the row query params', async () => {
    const calls: { text: string; values?: unknown[] }[] = [];
    const request = searchRequestSchema.parse({ listingType: 'sale', city: 'Bethesda', beds: '2' });
    const { scope, params } = buildSearchQuery(request);

    const envelope = await searchListings(fakePool(calls), request);

    const count = calls.find((call) => /count\(\*\)::int AS total/i.test(call.text));
    expect(count?.text).toContain(`FROM ${COUNT_SOURCE_SQL} WHERE ${scope} OFFSET 0) v`);
    expect(count?.text).toContain('s.property_id = v.property_id');
    // Read from the fence, `property_type` costs a `properties` lookup for every row of the city.
    expect(count?.text).not.toContain('v.property_type');
    expect(count?.values).toEqual(params);
    expect(envelope.total).toBe(7);
  });

  describe('the page query (#1050)', () => {
    const pageOf = async (input: Record<string, string>) => {
      const calls: { text: string; values?: unknown[] }[] = [];
      const request = searchRequestSchema.parse(input);
      await searchListings(fakePool(calls), request);
      const pages = calls.filter((call) => /LIMIT \$\d+ OFFSET/.test(call.text));
      expect(pages).toHaveLength(1);
      const [head = '', outer = ''] = (pages[0]?.text ?? '').split(') page\n');
      const inner = head.slice(head.indexOf('(SELECT v.id'));
      return { inner, outer, values: pages[0]?.values, ...buildSearchQuery(request) };
    };

    it('joins the view, the media and the prices to the picked ids only', async () => {
      const { inner, outer, values, params, orderBy } = await pageOf({
        city: 'Bethesda',
        sort: 'newest',
        page: '3',
        pageSize: '24',
      });
      expect(inner).not.toContain('listing_media');
      expect(inner).not.toContain('listing_search_v');
      expect(outer).toContain('JOIN listing_search_v v ON v.id = page.id');
      expect(outer).toContain('listing_media');
      expect(outer).toContain(`ORDER BY ${orderBy}`);
      expect(values).toEqual([...params, 24, 48]);
    });

    it.each<Record<string, string>>([{ city: 'Bethesda' }, { state: 'MD' }, { zip: '20814' }])(
      'sorts the scope of one place before the collapse: %j',
      async (place) => {
        const { inner, scope, orderBy } = await pageOf(place);
        expect(inner).toContain(
          `FROM ${COUNT_SOURCE_SQL} WHERE ${scope} ORDER BY ${orderBy} OFFSET 0) v`,
        );
        expect(inner).toContain('s.property_id = v.property_id');
        expect(inner).not.toContain('v.property_type');
      },
    );

    it.each<Record<string, string>>([{}, { listingType: 'sale', beds: '2' }])(
      'walks a sort index when the request names no place: %j',
      async (input) => {
        const { inner, where } = await pageOf(input);
        expect(inner).toContain(`FROM listing_search_v v WHERE ${where}`);
        expect(inner).not.toContain('OFFSET 0');
      },
    );
  });

  describe('a sold search (#1068)', () => {
    const run = async (input: Record<string, string>) => {
      const calls: { text: string; values?: unknown[] }[] = [];
      const request = searchRequestSchema.parse({ listingType: 'sold', ...input });
      await searchListings(fakePool(calls), request);
      const page = calls.find((call) => /LIMIT \$\d+ OFFSET/.test(call.text))?.text ?? '';
      return {
        ...buildSearchQuery(request),
        count: calls.find((call) => /count\(\*\)::int AS total/i.test(call.text))?.text ?? '',
        inner: page.slice(page.indexOf('(SELECT v.id'), page.indexOf(') page\n')),
      };
    };

    it('may skip the collapse, which hides only a record whose own status is live', () => {
      expect(LIVE_STATUSES).not.toContain('Sold');
      const live = LIVE_STATUSES.map((status) => `'${status}'`).join(', ');
      expect(sameHomeConditions(VIEW_SUBJECT)).toContain(`v.status IN (${live})`);
      const [, hiding = ''] = collapseCondition().split('OR NOT EXISTS (');
      expect(hiding).toContain(`v.status IN (${live})`);
    });

    it.each<Record<string, string>>([
      { city: 'Bethesda', state: 'MD' },
      { state: 'MD', sort: 'price-asc', propertyType: 'Condo' },
      { zip: '20814', beds: '2' },
    ])('counts and sorts the scope of one place on the light source: %j', async (input) => {
      const { count, inner, scope, orderBy } = await run(input);
      expect(count.endsWith(`FROM ${COUNT_SOURCE_SQL} WHERE ${scope}`)).toBe(true);
      expect(inner).toContain(
        `FROM (SELECT v.* FROM ${COUNT_SOURCE_SQL} WHERE ${scope} ORDER BY ${orderBy} OFFSET 0) v`,
      );
      expect(inner).not.toContain('listing_search_v');
      expect(count + inner).not.toContain('NOT EXISTS');
    });

    it.each<Record<string, string>>([{}, { query: 'oak' }, { query: 'oak', city: 'Bethesda' }])(
      'reads the page from listing_search_v with no place or with text: %j',
      async (input) => {
        const { count, inner, scope } = await run(input);
        expect(inner).toContain(`FROM listing_search_v v WHERE ${scope}`);
        expect(count + inner).not.toContain('NOT EXISTS');
      },
    );
  });

  describe('a text search (#1065)', () => {
    const run = async (input: Record<string, string>) => {
      const calls: { text: string; values?: unknown[] }[] = [];
      const request = searchRequestSchema.parse(input);
      await searchListings(fakePool(calls), request);
      return {
        ...buildSearchQuery(request),
        count: calls.find((call) => /count\(\*\)::int AS total/i.test(call.text))?.text,
        page: calls.find((call) => /LIMIT \$\d+ OFFSET/.test(call.text))?.text ?? '',
      };
    };

    it.each<Record<string, string>>([
      { query: 'oak' },
      { query: 'in', sort: 'price-asc' },
      { query: 'oak', city: 'Bethesda', state: 'MD' },
      { street: 'Main', query: 'oak', propertyType: 'Condo' },
    ])('fences the other filters, matches the text, then collapses: %j', async (input) => {
      const { count, page, filters, text, orderBy } = await run(input);
      expect(filters).not.toMatch(/strpos/);

      const matched = `FROM (SELECT v.* FROM (SELECT v.* FROM ${TEXT_VIEW_SQL} WHERE ${filters} OFFSET 0) v WHERE ${text}`;
      expect(count).toContain(`${matched} OFFSET 0) v WHERE (NOT EXISTS`);
      expect(page).toContain(`${matched} ORDER BY ${orderBy} OFFSET 0) v WHERE (NOT EXISTS`);
      expect(count).not.toContain('listing_search_v');
      expect(page.match(/listing_search_v/g)).toHaveLength(1);
      expect(page).toContain('JOIN listing_search_v v ON v.id = page.id');
    });

    it.each<Record<string, string>>([
      { query: 'oak', boundary: '{"type":"Polygon","coordinates":[[[0,0],[0,1],[1,1],[0,0]]]}' },
    ])('reads listing_search_v when the text view does not serve it: %j', async (input) => {
      const { count, page, where } = await run(input);
      for (const statement of [count, page]) {
        expect(statement).toContain(`FROM listing_search_v v WHERE ${where}`);
        expect(statement).not.toContain('listing_text_v');
      }
    });
  });
});

describe('getListingsMeta reads listings, not the view (#1050)', () => {
  it('uses the visibility predicate and no view join', async () => {
    const calls: { text: string; values?: unknown[] }[] = [];

    await getListingsMeta(fakePool(calls));

    const text = calls.find((call) => /listing_count/.test(call.text))?.text ?? '';
    expect(text).toContain('FROM listings l');
    expect(text).toContain('l.deleted_at IS NULL');
    expect(text).not.toContain('listing_search_v');
  });
});
