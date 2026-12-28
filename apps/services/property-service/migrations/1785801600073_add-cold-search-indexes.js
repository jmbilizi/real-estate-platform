exports.shorthands = undefined;

/**
 * #1050. The first search of a large city passed the 4 s statement timeout, because it read tens of
 * thousands of pages from disk. These indexes let the reads skip the `listings` heap.
 *
 * 1. `idx_listings_live_place`: the count and the page order of a place search. It holds each live
 *    record with the columns that the common filters, the sorts and the #716 collapse read.
 * 2. `idx_listings_live_home`: the collapse's sibling probe. It replaces `idx_listings_live_property`
 *    (migration 055) and adds `unit_id`, so another unit of the same building is no sibling.
 * 3. `idx_listings_meta`: `GET /listings/meta`, which read the whole table.
 *
 * The WHERE clauses repeat `LISTING_VISIBILITY_SQL` (`columns.ts`) and `LIVE_STATUSES`
 * (`collapse.ts`). The planner cannot use an index when they differ.
 *
 * An index-only scan reads the heap for each page that changed after the last vacuum. The default
 * autovacuum threshold is 20% of the table, about 160,000 rows. 2% keeps the scans on the index.
 *
 * `CONCURRENTLY`, in a non-transactional migration (#755 guard). A failed build leaves an INVALID
 * index of the same name, so each build drops the name first.
 */
const VISIBLE = `deleted_at IS NULL
        AND internet_display_allowed
        AND consumer_status IS NOT NULL
        AND (consumer_status <> 'Sold' OR close_date IS NOT NULL)`;
const LIVE = "consumer_status IN ('Active', 'Coming Soon', 'Pending')";

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.noTransaction();

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_place');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_live_place
      ON listings (lower(state), lower(city), listing_type, consumer_status)
      INCLUDE (state, city, zip5, id, property_id, unit_id, office_name, beds, baths_display,
               living_sqft, list_price, price_display_allowed, price_reduced,
               price_history_display_allowed, new_construction, listed_at, featured, last_updated)
      WHERE ${VISIBLE}
        AND ${LIVE}
  `);

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_home');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_live_home
      ON listings (property_id, id)
      INCLUDE (unit_id)
      WHERE deleted_at IS NULL
        AND internet_display_allowed
        AND ${LIVE}
  `);
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_property');

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_meta');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_meta
      ON listings (source, last_updated)
      WHERE ${VISIBLE}
  `);

  pgm.sql(`
    ALTER TABLE listings SET (
      autovacuum_vacuum_scale_factor = 0.02,
      autovacuum_vacuum_insert_scale_factor = 0.02
    )
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.noTransaction();
  pgm.sql(`
    ALTER TABLE listings RESET (
      autovacuum_vacuum_scale_factor,
      autovacuum_vacuum_insert_scale_factor
    )
  `);
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_meta');
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_property');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_live_property
      ON listings (property_id, id)
      WHERE deleted_at IS NULL
        AND internet_display_allowed
        AND ${LIVE}
  `);
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_home');
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_place');
};
