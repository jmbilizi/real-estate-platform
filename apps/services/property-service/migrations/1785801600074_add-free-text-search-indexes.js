exports.shorthands = undefined;

/**
 * #1065. A free-text search passed the 4 s statement timeout on a cold cache. It read the heap of
 * `listings`, `properties` and `units` for every live record.
 *
 * `listing_text_v` holds the columns that the filters, the sorts and the #716 collapse read, plus
 * the masked `title` and `address`. Each column has the value that `listing_search_v` gives it. The
 * view exists because application SQL must never name `street_line` (#48).
 * `listing-search-view.spec.ts` compares the two views. A migration that replaces
 * `listing_search_v` must keep them equal. The lookups are scalar subselects, not joins, because
 * Postgres drops the ones that a query does not read.
 *
 * Three covering indexes serve the view:
 *
 * 1. `idx_listings_live_text`: each live record. The key ends with `property_id`, so the address
 *    lookups walk the next index in order. The key starts with the listing type, so the planner
 *    does not use this wide index for the collapse's probes by property.
 * 2. `idx_properties_text`: the street line, and the property type of a masked title.
 * 3. `idx_units_number`: the number of a unit.
 *
 * Trigram indexes do not fit. They cannot serve a term shorter than three characters, and a common
 * word such as "street" reads most of the `properties` heap.
 *
 * The WHERE clause repeats `LISTING_VISIBILITY_SQL` (`columns.ts`) and `LIVE_STATUSES`
 * (`collapse.ts`). The planner cannot use the index when they differ.
 *
 * An index-only scan reads the heap for each row that changed after the last vacuum. This search
 * reads every live record, so 4,000 changed listings doubled its pages. The autovacuum threshold of
 * the three tables is 0.25%, about 2,000 listings. Migration 073 set 2% on `listings`.
 *
 * `CONCURRENTLY`, in a non-transactional migration (#755 guard). A failed build leaves an INVALID
 * index of the same name, so each build drops the name first.
 */
const VISIBLE = `deleted_at IS NULL
        AND internet_display_allowed
        AND consumer_status IS NOT NULL
        AND (consumer_status <> 'Sold' OR close_date IS NOT NULL)`;
const LIVE = "consumer_status IN ('Active', 'Coming Soon', 'Pending')";

const autovacuumAt = (table, factor) => `
    ALTER TABLE ${table} SET (
      autovacuum_vacuum_scale_factor = ${factor},
      autovacuum_vacuum_insert_scale_factor = ${factor}
    )
  `;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.noTransaction();

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_text');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_listings_live_text
      ON listings (listing_type, consumer_status, property_id)
      INCLUDE (id, unit_id, title, address_display_allowed, neighborhood, city, state, zip5,
               office_name, beds, baths_display, living_sqft, list_price, price_display_allowed,
               price_reduced, price_history_display_allowed, new_construction, listed_at, featured,
               last_updated)
      WHERE ${VISIBLE}
        AND ${LIVE}
  `);

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_properties_text');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_properties_text
      ON properties (id) INCLUDE (street_line, property_type)
  `);

  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_units_number');
  pgm.sql(`
    CREATE INDEX CONCURRENTLY idx_units_number
      ON units (id) INCLUDE (unit_number)
  `);

  for (const table of ['listings', 'properties', 'units']) {
    pgm.sql(autovacuumAt(table, 0.0025));
  }

  pgm.sql('DROP VIEW IF EXISTS listing_text_v');
  pgm.sql(`
    CREATE VIEW listing_text_v AS
    SELECT
      l.id,
      l.property_id,
      l.unit_id,

      CASE
        WHEN l.address_display_allowed THEN l.title
        ELSE (SELECT p.property_type FROM properties p WHERE p.id = l.property_id)
          || ' in ' || l.city || ', ' || l.state
      END                                                   AS title,

      CASE
        WHEN l.address_display_allowed
        THEN (SELECT p.street_line FROM properties p WHERE p.id = l.property_id)
          || COALESCE(' ' || (SELECT u.unit_number FROM units u WHERE u.id = l.unit_id), '')
      END                                                   AS address,
      CASE WHEN l.address_display_allowed THEN l.latitude  END AS latitude,
      CASE WHEN l.address_display_allowed THEN l.longitude END AS longitude,

      l.city,
      l.state,
      l.zip5                                                AS zip,
      l.neighborhood,
      (SELECT p.county_fips FROM properties p WHERE p.id = l.property_id) AS county_fips,

      l.listing_type,
      l.consumer_status                                     AS status,
      (SELECT p.property_type FROM properties p WHERE p.id = l.property_id) AS property_type,
      l.office_name,

      CASE WHEN l.price_display_allowed THEN l.list_price END AS price,
      CASE
        WHEN l.price_history_display_allowed THEN l.price_reduced ELSE false
      END                                                   AS price_reduced,

      l.beds,
      l.baths_display                                       AS baths,
      l.living_sqft                                         AS sqft,
      l.amenities,
      l.new_construction,
      l.listed_at,
      l.featured,
      l.last_updated,

      (SELECT oh.starts_at
         FROM listing_open_houses oh
        WHERE oh.listing_id = l.id
          AND NOT oh.is_cancelled
          AND oh.ends_at > now()
        ORDER BY oh.starts_at, oh.id
        LIMIT 1)                                            AS open_house_starts_at
    FROM listings l
    WHERE l.deleted_at IS NULL
      AND l.internet_display_allowed
      AND l.consumer_status IS NOT NULL
      AND (l.consumer_status <> 'Sold' OR l.close_date IS NOT NULL)
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.noTransaction();
  pgm.sql('DROP VIEW IF EXISTS listing_text_v');
  // Migration 073 set this value.
  pgm.sql(autovacuumAt('listings', 0.02));
  for (const table of ['properties', 'units']) {
    pgm.sql(`
      ALTER TABLE ${table} RESET (
        autovacuum_vacuum_scale_factor,
        autovacuum_vacuum_insert_scale_factor
      )
    `);
  }
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_units_number');
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_properties_text');
  pgm.sql('DROP INDEX CONCURRENTLY IF EXISTS idx_listings_live_text');
};
