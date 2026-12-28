import { LIVE_STATUSES } from '../listings/collapse';
import { LISTING_VISIBILITY_SQL } from '../listings/columns';

interface FakePgm {
  noTransaction: () => void;
  sql: (text: string) => void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../migrations/1785801600073_add-cold-search-indexes.js') as {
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

/** The planner uses each partial index only while its WHERE matches the query's. */
describe('migration 073, cold search indexes (#1050)', () => {
  const { statements, noTransaction } = run(migration.up);
  const create = (name: string): string =>
    statements.find((text) => text.startsWith(`CREATE INDEX CONCURRENTLY ${name} `)) ?? '';
  const visible = squash(LISTING_VISIBILITY_SQL.replace(/\bl\./g, ''));
  const live = `consumer_status IN (${LIVE_STATUSES.map((status) => `'${status}'`).join(', ')})`;

  it('runs outside a transaction', () => {
    expect(noTransaction).toBe(true);
    expect(run(migration.down).noTransaction).toBe(true);
  });

  it('covers a place search with the visibility rule and the live statuses', () => {
    expect(create('idx_listings_live_place')).toMatch(
      /ON listings \(lower\(state\), lower\(city\), listing_type, consumer_status\)/,
    );
    expect(create('idx_listings_live_place')).toContain(`WHERE ${visible} AND ${live}`);
  });

  it('replaces the sibling probe index only after the new one exists', () => {
    expect(create('idx_listings_live_home')).toContain(
      `ON listings (property_id, id) INCLUDE (unit_id) WHERE deleted_at IS NULL AND internet_display_allowed AND ${live}`,
    );
    const dropOld = statements.findIndex((text) => text.endsWith('idx_listings_live_property'));
    expect(dropOld).toBeGreaterThan(statements.indexOf(create('idx_listings_live_home')));
  });

  it('covers the meta read with the visibility rule', () => {
    expect(create('idx_listings_meta')).toContain(
      `ON listings (source, last_updated) WHERE ${visible}`,
    );
  });
});
