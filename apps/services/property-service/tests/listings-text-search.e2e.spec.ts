import axios from 'axios';
import { listingsEnvelopeSchema } from '@cribstop/property-contracts';
import { closePool, getPool } from '../src/db/pool';
import { removeCollapseFixtures, type SeededHome, seedHomes } from './support/collapse-fixtures';

/**
 * #1065. Free-text search with no place, against a REAL service and a REAL database. The search
 * reads `listing_text_v`, so the suite also compares that view with `listing_search_v` row by row.
 */

const OLD = '2026-09-18T00:00:00.000Z';
const NEW = '2026-10-03T00:00:00.000Z';

const RELIST = '1 Qzxtext Rd';
const HIDDEN = '2 Qzxtext Rd';
const UNITS = '3 Qzxtext Rd';
const PERCENT = '4 Qzx100% Rd';
const UNDERSCORE = '5 Qzx_a Rd';
const BACKSLASH = '6 Qzx\\s Rd';
const QUOTES = '7 Qzx\'b "c" Rd';
const ACCENT = '8 QZXÉCOLE Rd';
// #1070. The feed mapper stores the abbreviation. Some rows hold the full word.
const SHORT = '10 Qzxmain St';
const FULL = '11 Qzxmain Street';
const STATION = '12 Qzxmain Station Rd';
const HIDDEN_STREET = '13 Qzxmain St';

const pool = getPool();
let seeded: Record<string, SeededHome>;

const idAt = (street: string, index = 0): string => {
  const id = seeded[street]?.ids[index];
  if (!id) {
    throw new Error(`No record ${index} for ${street}`);
  }
  return id;
};

async function search(params: Record<string, unknown>): Promise<{ ids: string[]; total: number }> {
  const response = await axios.get('/listings', { params: { pageSize: 100, ...params } });
  const { results, total } = listingsEnvelopeSchema.parse(response.data);
  return { ids: results.map((card) => card.id), total };
}

beforeAll(async () => {
  seeded = await seedHomes(pool, [
    { street: RELIST, records: [{ listedAt: OLD }, { listedAt: NEW }] },
    { street: HIDDEN, records: [{ addressHidden: true }] },
    { street: HIDDEN_STREET, records: [{ addressHidden: true }] },
    { street: UNITS, propertyType: 'Condo', units: ['PH-1'], records: [{ unit: 0 }] },
    ...[PERCENT, UNDERSCORE, BACKSLASH, QUOTES, ACCENT, SHORT, FULL, STATION].map((street) => ({
      street,
      records: [{}],
    })),
  ]);
});

afterAll(async () => {
  await removeCollapseFixtures(pool);
  await closePool();
});

describe('free-text search with no place (#1065)', () => {
  it('counts and returns one card per home, and never the home that withholds its address', async () => {
    const { ids, total } = await search({ query: 'qzxTEXT' });
    expect([...ids].sort()).toEqual([idAt(RELIST, 1), idAt(UNITS)].sort());
    expect(total).toBe(2);
    expect((await search({ query: HIDDEN })).total).toBe(0);
    expect((await search({ street: HIDDEN })).total).toBe(0);
  });

  it('matches across the street line and the unit number', async () => {
    expect((await search({ query: 'qzxtext rd ph-1' })).ids).toEqual([idAt(UNITS)]);
  });

  it.each([
    ['%', 'qzx100%', PERCENT],
    ['_', 'qzx_', UNDERSCORE],
    ['a backslash', 'qzx\\', BACKSLASH],
    ['quotes', 'qzx\'b "c"', QUOTES],
    ['an accent in the other case', 'qzxéc', ACCENT],
  ])('reads %s as a literal', async (_label, query, street) => {
    expect(await search({ query })).toEqual({ ids: [idAt(street)], total: 1 });
  });

  it('keeps every other filter and the sold gate on each branch of the match', async () => {
    expect((await search({ query: 'qzx', maxPrice: 1 })).total).toBe(0);
    expect((await search({ query: 'qzx', listingType: 'rent' })).total).toBe(0);
    expect((await search({ query: 'qzx', listingType: 'sold' })).total).toBe(0);
  });

  it('answers a term with no match', async () => {
    expect(await search({ query: 'qzxnomatch' })).toEqual({ ids: [], total: 0 });
  });

  it.each(['Qzxmain St', 'qzxmain street', 'QZXMAIN ST.'])(
    'finds both forms of the street suffix for %s, in the list, the map and the groups (#1070)',
    async (text) => {
      const expected = [idAt(SHORT), idAt(FULL)].sort();
      for (const key of ['query', 'street']) {
        const { ids, total } = await search({ [key]: text });
        expect([...ids].sort()).toEqual(expected);
        expect(total).toBe(2);
        for (const path of ['/listings/zips', '/listings/brokers']) {
          const groups = await axios.get(path, { params: { [key]: text } });
          expect(groups.data.listingTotal).toBe(2);
        }
      }

      const { rows } = await pool.query<{ latitude: number; longitude: number }>(
        'SELECT latitude, longitude FROM listings WHERE id = $1',
        [idAt(SHORT)],
      );
      const { latitude: lat, longitude: lng } = rows[0] as { latitude: number; longitude: number };
      for (const span of [0.04, 2]) {
        const bounds = [lng - span, lat - span, lng + span, lat + span].join(',');
        const map = await axios.get('/listings/map', { params: { query: text, bounds } });
        expect(map.data.pins.map((pin: { id: string }) => pin.id).sort()).toEqual(expected);
        expect(map.data.total).toBe(2);
        expect((await search({ query: text, bounds })).total).toBe(2);
      }
    },
  );

  it('never matches a withheld address through the other form of its suffix (#1070)', async () => {
    for (const text of [HIDDEN_STREET, '13 Qzxmain Street']) {
      expect((await search({ query: text })).total).toBe(0);
      expect((await search({ street: text })).total).toBe(0);
    }
  });

  it('reads the same rows as listing_search_v', async () => {
    const { rows: columns } = await pool.query<{ names: string }>(
      `SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) AS names
         FROM pg_attribute WHERE attrelid = 'listing_text_v'::regclass AND attnum > 0`,
    );
    const names = columns[0]?.names ?? '';
    const { rows } = await pool.query<{ rows: number; missing: number; extra: number }>(
      `WITH t AS MATERIALIZED (SELECT ${names} FROM listing_text_v),
            s AS MATERIALIZED (SELECT ${names} FROM listing_search_v)
       SELECT (SELECT count(*)::int FROM s) AS rows,
              (SELECT count(*)::int FROM (SELECT * FROM s EXCEPT SELECT * FROM t) d) AS missing,
              (SELECT count(*)::int FROM (SELECT * FROM t EXCEPT SELECT * FROM s) d) AS extra`,
    );
    expect(rows[0]?.rows).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({ missing: 0, extra: 0 });
  });
});
