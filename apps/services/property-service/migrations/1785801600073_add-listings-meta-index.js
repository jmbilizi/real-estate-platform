exports.shorthands = undefined;

/**
 * #1050. `GET /listings/meta` reads `max(last_updated)`, the distinct `source` values and the exact
 * count of the visible listings. Without a covering index that is a sequential scan of the whole
 * table plus a sort: 1.9 s on 825k rows, and it passes the statement timeout on a loaded node.
 * This index holds exactly the rows `LISTING_VISIBILITY_SQL` (`columns.ts`) selects and both columns
 * the read needs, so the read becomes an index-only scan (0.24 s, 3.6 MB on 825k rows).
 *
 * The WHERE must stay identical to `LISTING_VISIBILITY_SQL`, or the planner cannot use the index.
 * `CONCURRENTLY` in a non-transactional migration (#755 guard): the sync writes to `listings`
 * while the build runs.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.noTransaction();
  pgm.sql(`
    CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_listings_meta
      ON listings (source, last_updated)
      WHERE deleted_at IS NULL
        AND internet_display_allowed
        AND consumer_status IS NOT NULL
        AND (consumer_status <> 'Sold' OR close_date IS NOT NULL)
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.noTransaction();
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_meta');
};
