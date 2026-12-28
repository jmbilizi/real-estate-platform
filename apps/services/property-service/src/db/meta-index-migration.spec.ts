import { LISTING_VISIBILITY_SQL } from '../listings/columns';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../migrations/1785801600073_add-listings-meta-index.js') as {
  up: (pgm: { noTransaction: () => void; sql: (text: string) => void }) => void;
};

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * #1050. `/listings/meta` is served by an index-only scan only while the index WHERE equals the
 * query WHERE. Measured on 825k rows: 1.9 s without the index, 0.24 s with it.
 */
describe('idx_listings_meta (#1050)', () => {
  it('builds concurrently, outside a transaction, with the visibility predicate', () => {
    const statements: string[] = [];
    let noTransaction = false;
    migration.up({
      noTransaction: () => {
        noTransaction = true;
      },
      sql: (text) => statements.push(text),
    });
    expect(noTransaction).toBe(true);
    const create = squash(statements.join(' '));
    expect(create).toContain('CREATE INDEX CONCURRENTLY');
    expect(create).toContain('ON listings (source, last_updated)');
    expect(create).toContain(`WHERE ${squash(LISTING_VISIBILITY_SQL.replace(/\bl\./g, ''))}`);
  });
});
