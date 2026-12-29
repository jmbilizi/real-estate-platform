exports.shorthands = undefined;

/**
 * #1068. The first sold search of a large city passed the 4 s statement timeout. The indexes of
 * migrations 073 and 074 hold live records only, so the count read the `listings` heap for every
 * sold record of the city.
 *
 * `idx_listings_sold_place` holds each visible sold record with the columns that the common filters
 * and the sorts read. It leaves out the columns that only the #716 collapse reads, because the
 * collapse never hides a sold record. `property_id` serves the property type filter through
 * `idx_properties_text`.
 *
 * It is a separate index. Sold records in `idx_listings_live_place` would make every state-wide live
 * search read them too.
 *
 * The WHERE clause repeats `LISTING_VISIBILITY_SQL` (`columns.ts`). The planner cannot use the index
 * when they differ. `listing_type` is `sold` only when `consumer_status` is `Sold`.
 *
 * `city` and `state` are the only text of unlimited length here. `idx_listings_suggest_city` already
 * holds the same four values, so it already limits their size.
 *
 * `CONCURRENTLY`, in a non-transactional migration (#755 guard). A failed build leaves an INVALID
 * index of the same name, so the build drops the name first.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.noTransaction();
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_sold_place');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_sold_place
      ON listings (lower(state), lower(city))
      INCLUDE (state, city, zip5, id, property_id, listing_type, beds, baths_display, living_sqft,
               list_price, price_display_allowed, price_reduced, price_history_display_allowed,
               new_construction, listed_at, featured, last_updated)
      WHERE deleted_at IS NULL
        AND internet_display_allowed
        AND consumer_status IS NOT NULL
        AND (consumer_status <> 'Sold' OR close_date IS NOT NULL)
        AND listing_type = 'sold'
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.noTransaction();
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_sold_place');
};
