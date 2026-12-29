import { searchRequestSchema } from '@cribstop/property-contracts';
import { LISTING_VISIBILITY_SQL } from '../listings/columns';
import { COUNT_COLUMNS } from '../listings/count-source';
import { buildSearchQuery, SORT_ORDERS } from '../listings/search-query';

interface FakePgm {
  noTransaction: () => void;
  sql: (text: string) => void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../migrations/1785801600075_add-sold-place-index.js') as {
  up: (pgm: FakePgm) => void;
  down: (pgm: FakePgm) => void;
};

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

function run(step: (pgm: FakePgm) => void): { statements: string[]; noTransaction: boolean } {
  const statements: string[] = [];
  let noTransaction = false;
  step({
    noTransaction: () => {
      noTransaction = true;
    },
    sql: (text) => statements.push(squash(text)),
  });
  return { statements, noTransaction };
}

describe('migration 075, the sold place index (#1068)', () => {
  const { statements, noTransaction } = run(migration.up);
  const create = statements.find((text) => text.startsWith('CREATE INDEX CONCURRENTLY')) ?? '';

  it('runs outside a transaction, in both directions', () => {
    expect(noTransaction).toBe(true);
    expect(run(migration.down)).toEqual({
      statements: ['DROP INDEX CONCURRENTLY IF EXISTS idx_listings_sold_place'],
      noTransaction: true,
    });
  });

  it('keys on the place and holds the visible sold records', () => {
    const visible = squash(LISTING_VISIBILITY_SQL.replace(/\bl\./g, ''));
    expect(create).toContain('idx_listings_sold_place ON listings (lower(state), lower(city))');
    expect(create.endsWith(`WHERE ${visible} AND listing_type = 'sold'`)).toBe(true);
  });

  it.each(
    Object.keys(SORT_ORDERS).map((sort) => [
      sort,
      { city: 'Bethesda', state: 'MD', zip: '20814', sort },
    ]),
  )('holds every column a sold search reads with the common filters, sort %s', (_sort, query) => {
    const { scope, orderBy } = buildSearchQuery(
      searchRequestSchema.parse({
        listingType: 'sold',
        propertyType: 'Condo',
        minPrice: '1',
        maxPrice: '2',
        beds: '1',
        baths: '1',
        minSqft: '1',
        newConstruction: 'true',
        priceReduced: 'true',
        listedWithinDays: '7',
        ...(query as Record<string, string>),
      }),
    );
    const read = [...`${scope} ${orderBy}`.matchAll(/\bv\.([a-z_]+)/g)].flatMap(([, name]) => {
      const expression = COUNT_COLUMNS.find((column) => column.name === name)?.expression ?? '';
      return [...expression.matchAll(/\bl\.([a-z0-9_]+)/g)].map((match) => match[1] ?? '');
    });
    const included = (/INCLUDE \(([^)]*)\)/.exec(create)?.[1] ?? '').split(', ');
    expect(read.length).toBeGreaterThan(10);
    expect(read.filter((column) => !included.includes(column))).toEqual([]);
  });
});
