/** Indexes for the search of services (#1080): category, place and price type. */
exports.up = (pgm) => {
  pgm.createIndex({ schema: 'services', name: 'service_listings' }, 'category_id', {
    name: 'service_listings_public_category',
    where: 'is_public',
  });
  pgm.createIndex(
    { schema: 'services', name: 'service_offerings' },
    ['listing_id', 'copy', 'price_type'],
    { name: 'service_offerings_listing_copy_type' },
  );
  // A provider serves a place when the key is in the approved copy: `published->'servicePlaces'`.
  pgm.sql(
    "CREATE INDEX service_providers_published_places ON services.service_providers USING gin ((published->'servicePlaces'))",
  );
};

exports.down = (pgm) => {
  pgm.sql('DROP INDEX services.service_providers_published_places');
  pgm.dropIndex({ schema: 'services', name: 'service_offerings' }, [], {
    name: 'service_offerings_listing_copy_type',
  });
  pgm.dropIndex({ schema: 'services', name: 'service_listings' }, [], {
    name: 'service_listings_public_category',
  });
};
