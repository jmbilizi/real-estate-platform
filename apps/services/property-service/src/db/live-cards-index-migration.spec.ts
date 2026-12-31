import { searchRequestSchema } from '@cribstop/property-contracts';
import { LIVE_STATUSES } from '../listings/collapse';
import { LISTING_VISIBILITY_SQL } from '../listings/columns';
import { COUNT_COLUMNS } from '../listings/count-source';
import { buildSearchQuery, SORT_ORDERS } from '../listings/search-query';

interface FakePgm {
  noTransaction: () => void;
  sql: (text: string) => void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../migrations/1785801600076_replace-live-place-index.js') as {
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

describe('migration 076, the live cards index (#1102)', () => {
  const up = run(migration.up);
  const down = run(migration.down);
  const create = up.statements.find((text) => text.startsWith('CREATE INDEX')) ?? '';

  it('never locks the table: each statement is concurrent and outside a transaction', () => {
    for (const { statements, noTransaction } of [up, down]) {
      expect(noTransaction).toBe(true);
      expect(statements.filter((text) => !text.includes('INDEX CONCURRENTLY'))).toEqual([]);
    }
  });

  it('drops the replaced indexes only after the new one exists, in both directions', () => {
    const at = (statements: string[], text: string): number =>
      statements.findIndex((statement) => statement.startsWith(text));
    const created = at(up.statements, 'CREATE INDEX CONCURRENTLY idx_listings_live_cards');
    expect(created).toBeGreaterThan(-1);
    for (const old of ['idx_listings_live_place', 'idx_listings_neighborhood_group_status']) {
      expect(at(up.statements, `DROP INDEX CONCURRENTLY IF EXISTS ${old}`)).toBeGreaterThan(
        created,
      );
      expect(at(down.statements, `CREATE INDEX CONCURRENTLY ${old}`)).toBeGreaterThan(-1);
    }
    expect(down.statements.at(-1)).toBe(
      'DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_cards',
    );
  });

  it('keys on the place and holds the visible live records', () => {
    const visible = squash(LISTING_VISIBILITY_SQL.replace(/\bl\./g, ''));
    const live = `consumer_status IN (${LIVE_STATUSES.map((status) => `'${status}'`).join(', ')})`;
    expect(create).toContain(
      'ON listings (lower(state), lower(city), listing_type, consumer_status) INCLUDE',
    );
    expect(create.endsWith(`WHERE ${visible} AND ${live}`)).toBe(true);
  });

  it.each(Object.keys(SORT_ORDERS))(
    'holds every column that a place search or a neighborhoods read needs, sort %s',
    (sort) => {
      const { where, orderBy } = buildSearchQuery(
        searchRequestSchema.parse({
          city: 'Bethesda',
          state: 'MD',
          zip: '20814',
          neighborhood: 'Edgemoor',
          minPrice: '1',
          maxPrice: '2',
          beds: '1',
          baths: '1',
          minSqft: '1',
          newConstruction: 'true',
          priceReduced: 'true',
          listedWithinDays: '7',
          sort,
        }),
      );
      // The columns that `getNeighborhoods` groups, locates and sorts by.
      const grouping = 'v.id v.listing_type v.listed_at v.state v.city v.latitude v.longitude';
      const read = [...`${where} ${orderBy} ${grouping}`.matchAll(/\bv\.([a-z_]+)/g)].flatMap(
        ([, name]) => {
          const expression = COUNT_COLUMNS.find((column) => column.name === name)?.expression ?? '';
          return [...expression.matchAll(/\bl\.([a-z0-9_]+)/g)].map((match) => match[1] ?? '');
        },
      );
      const held = [
        ...(/INCLUDE \(([^)]*)\)/.exec(create)?.[1] ?? '').split(', '),
        'listing_type',
        'consumer_status',
      ];
      expect(read).toEqual(expect.arrayContaining(['neighborhood', 'office_name', 'latitude']));
      expect(read.filter((column) => !held.includes(column))).toEqual([]);
    },
  );
});
