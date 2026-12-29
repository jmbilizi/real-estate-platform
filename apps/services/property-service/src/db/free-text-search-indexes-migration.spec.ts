import { COUNT_COLUMNS } from '../listings/count-source';
import { LIVE_STATUSES } from '../listings/collapse';
import { LISTING_VISIBILITY_SQL } from '../listings/columns';

interface FakePgm {
  noTransaction: () => void;
  sql: (text: string) => void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../migrations/1785801600074_add-free-text-search-indexes.js') as {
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

/** `listing-search-view.spec.ts` compares the view of this migration with `listing_search_v`. */
describe('migration 074, free-text search indexes (#1065)', () => {
  const { statements, noTransaction } = run(migration.up);
  const create = (name: string): string =>
    statements.find((text) => text.startsWith(`CREATE INDEX CONCURRENTLY ${name} `)) ?? '';
  const liveText = create('idx_listings_live_text');

  it('runs outside a transaction', () => {
    expect(noTransaction).toBe(true);
    expect(run(migration.down).noTransaction).toBe(true);
  });

  it('indexes the live records with the visibility rule and the live statuses', () => {
    const visible = squash(LISTING_VISIBILITY_SQL.replace(/\bl\./g, ''));
    const live = `consumer_status IN (${LIVE_STATUSES.map((status) => `'${status}'`).join(', ')})`;
    expect(liveText).toContain(
      'ON listings (listing_type, consumer_status, property_id) INCLUDE (',
    );
    expect(liveText).toContain(`WHERE ${visible} AND ${live}`);
  });

  /** A column that the index lacks sends every free-text search back to the heap. */
  it('covers the listings columns that a search reads', () => {
    const covered = new Set(liveText.split(' WHERE ')[0]?.match(/\w+/g));
    // These stay on the heap: a coordinate or amenity filter is rare, the rest are lookups.
    const uncovered = ['latitude', 'longitude', 'amenities'];
    const lookups = ['property_type', 'county_fips', 'open_house_starts_at'];
    const read = COUNT_COLUMNS.filter(({ name }) => ![...uncovered, ...lookups].includes(name))
      .flatMap(({ expression }) => expression.match(/\bl\.\w+/g) ?? [])
      .map((column) => column.slice(2));
    expect([...read, 'title', 'address_display_allowed'].filter((c) => !covered.has(c))).toEqual(
      [],
    );
  });

  it('covers the address lookups', () => {
    expect(create('idx_properties_text')).toContain(
      'ON properties (id) INCLUDE (street_line, property_type)',
    );
    expect(create('idx_units_number')).toContain('ON units (id) INCLUDE (unit_number)');
  });

  it('vacuums the three tables often, and restores the threshold of migration 073', () => {
    const factorOf = (list: string[], table: string): string | undefined =>
      list
        .map((text) =>
          new RegExp(
            `ALTER TABLE ${table} SET \\( autovacuum_vacuum_scale_factor = ([\\d.]+)`,
          ).exec(text),
        )
        .find(Boolean)?.[1];
    for (const table of ['listings', 'properties', 'units']) {
      expect(factorOf(statements, table)).toBe('0.0025');
    }
    expect(factorOf(run(migration.down).statements, 'listings')).toBe('0.02');
  });

  it('drops every object it creates', () => {
    const down = run(migration.down).statements.join('\n');
    for (const statement of statements.filter((text) => text.startsWith('CREATE'))) {
      const name = /^CREATE (?:INDEX CONCURRENTLY|VIEW) (\w+)/.exec(statement)?.[1];
      expect(name).toBeDefined();
      expect(down).toContain(`IF EXISTS ${name}`);
    }
  });
});
