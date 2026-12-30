exports.shorthands = undefined;

/**
 * #1102. `GET /listings/neighborhoods` passed the 4 s statement timeout with no city and in large
 * cities. It read the `listings` heap for every live record, because its index held none of the
 * columns that the #716 collapse reads.
 *
 * `idx_listings_live_cards` is `idx_listings_live_place` (migration 073) plus `neighborhood`, the
 * coordinates and the address flag that masks them. A place search and the neighborhoods read now
 * share one index. A second index would hold the same live records again.
 *
 * `idx_listings_neighborhood_group_status` (migration 043) goes. The neighborhoods read was its only
 * user.
 *
 * `idx_listings_live_text` (migration 074) already holds the text columns of this index and a title,
 * so it already limits their size.
 *
 * The WHERE clause repeats `LISTING_VISIBILITY_SQL` (`columns.ts`) and `LIVE_STATUSES`
 * (`collapse.ts`). The planner cannot use the index when they differ.
 *
 * `CONCURRENTLY`, in a non-transactional migration (#755 guard). The old indexes go last, so a search
 * always has one. A failed build leaves an INVALID index of the same name, so each build drops the
 * name first.
 */
const VISIBLE = `deleted_at IS NULL
        AND internet_display_allowed
        AND consumer_status IS NOT NULL
        AND (consumer_status <> 'Sold' OR close_date IS NOT NULL)`;
const LIVE = "consumer_status IN ('Active', 'Coming Soon', 'Pending')";

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.noTransaction();

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_cards');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_live_cards
      ON listings (lower(state), lower(city), listing_type, consumer_status)
      INCLUDE (state, city, neighborhood, zip5, id, property_id, unit_id, office_name, beds,
               baths_display, living_sqft, list_price, price_display_allowed, price_reduced,
               price_history_display_allowed, new_construction, listed_at, featured, last_updated,
               address_display_allowed, latitude, longitude)
      WHERE ${VISIBLE}
        AND ${LIVE}
  `);
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_place');
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_neighborhood_group_status');
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.noTransaction();

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_neighborhood_group_status');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_neighborhood_group_status
      ON listings (lower(state), lower(neighborhood), lower(city))
      INCLUDE (state, neighborhood, city, listing_type, consumer_status)
      WHERE ${VISIBLE}
        AND neighborhood IS NOT NULL
  `);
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
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_cards');
};
