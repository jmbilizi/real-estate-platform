import axios from 'axios';
import { listingsEnvelopeSchema } from '@cribstop/property-contracts';
import { closePool, getPool } from '../src/db/pool';
import {
  COLLAPSE_CITY,
  COLLAPSE_STATE,
  removeCollapseFixtures,
  type SeededHome,
  seedHomes,
} from './support/collapse-fixtures';

/**
 * #1068. A sold search of one city, against a REAL service and a REAL database. The search skips the
 * one-card-per-home collapse, so the suite checks that the collapse has nothing to hide.
 */

const RELISTED = '1 Sold Rule Ln';
const TWICE = '2 Sold Rule Ln';
const NO_CLOSE_DATE = '3 Sold Rule Ln';
const HIDDEN_PRICE = '4 Sold Rule Ln';

const pool = getPool();
let seeded: Record<string, SeededHome>;

const idAt = (street: string, index = 0): string => {
  const id = seeded[street]?.ids[index];
  if (!id) {
    throw new Error(`No record ${index} for ${street}`);
  }
  return id;
};

async function search(params: Record<string, unknown>) {
  const response = await axios.get('/listings', {
    params: { city: COLLAPSE_CITY, state: COLLAPSE_STATE, pageSize: 100, ...params },
  });
  const { results, total, pageCount } = listingsEnvelopeSchema.parse(response.data);
  return { ids: results.map((card) => card.id), total, pageCount };
}

beforeAll(async () => {
  const sold = { status: 'Sold', closeDate: '2026-10-20' } as const;
  seeded = await seedHomes(pool, [
    {
      street: RELISTED,
      records: [
        { ...sold, listPrice: 300000, lastUpdated: '2026-10-20T00:00:00.000Z' },
        { status: 'Active', listPrice: 310000 },
      ],
    },
    {
      street: TWICE,
      records: [
        { ...sold, listPrice: 200000, lastUpdated: '2026-10-22T00:00:00.000Z' },
        { ...sold, listPrice: 210000, lastUpdated: '2026-10-21T00:00:00.000Z' },
      ],
    },
    { street: NO_CLOSE_DATE, records: [{ status: 'Sold' }] },
    {
      street: HIDDEN_PRICE,
      records: [
        {
          ...sold,
          listPrice: 100000,
          priceAllowed: false,
          lastUpdated: '2026-10-23T00:00:00.000Z',
        },
      ],
    },
  ]);
});

afterAll(async () => {
  await removeCollapseFixtures(pool);
  await closePool();
});

describe('a sold search of one city (#1068)', () => {
  it.each([
    ['newest', [HIDDEN_PRICE, 0, TWICE, 0, TWICE, 1, RELISTED, 0]],
    ['price-asc', [TWICE, 0, TWICE, 1, RELISTED, 0, HIDDEN_PRICE, 0]],
    ['price-desc', [RELISTED, 0, TWICE, 1, TWICE, 0, HIDDEN_PRICE, 0]],
  ] as const)('returns every sold record in %s order, page by page', async (sort, cells) => {
    const expected = [0, 2, 4, 6].map((i) => idAt(cells[i] as string, cells[i + 1] as number));
    expect(await search({ listingType: 'sold', sort })).toEqual({
      ids: expected,
      total: 4,
      pageCount: 1,
    });
    const pages = [1, 2, 3].map((page) =>
      search({ listingType: 'sold', sort, page, pageSize: 3 }).then((result) => {
        expect(result).toMatchObject({ total: 4, pageCount: 2 });
        return result.ids;
      }),
    );
    expect(await Promise.all(pages)).toEqual([expected.slice(0, 3), expected.slice(3), []]);
  });

  it('applies the filters and an explicit status', async () => {
    expect((await search({ listingType: 'sold', minPrice: 205000 })).total).toBe(2);
    expect((await search({ listingType: 'sold', propertyType: 'Condo' })).total).toBe(0);
    expect((await search({ listingType: 'sold', status: 'Active' })).total).toBe(0);
  });

  it.each(['sale', 'all'])('keeps sold records out of listingType=%s', async (listingType) => {
    expect(await search({ listingType })).toMatchObject({ ids: [idAt(RELISTED, 1)], total: 1 });
  });
});
