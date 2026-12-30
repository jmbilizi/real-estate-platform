/** Topics of a post (#1084). Staff add and close topics. The first rows come from this migration. */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'connect', name: 'topics' },
    {
      slug: { type: 'text', primaryKey: true },
      name: { type: 'text', notNull: true },
      sort_order: { type: 'integer', notNull: true, default: 0 },
      // A closed topic takes no new post. Posts that use it stay.
      is_open: { type: 'boolean', notNull: true, default: true },
      // The group kinds that use the topic.
      kinds: { type: 'text[]', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  pgm.addConstraint({ schema: 'connect', name: 'topics' }, 'topics_shape', {
    check:
      "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND cardinality(kinds) > 0 " +
      "AND kinds <@ ARRAY['city', 'neighborhood', 'professional', 'topic']",
  });
  pgm.sql(`
    INSERT INTO connect.topics (slug, name, sort_order, kinds) VALUES
      ('home-upkeep', 'Home upkeep', 10, ARRAY['city', 'neighborhood', 'professional', 'topic']),
      ('moving-in', 'Moving in', 20, ARRAY['city', 'neighborhood', 'professional', 'topic']),
      ('local-notices', 'Local notices', 30, ARRAY['city', 'neighborhood', 'professional', 'topic']),
      ('buying-renting-questions', 'Buying and renting questions', 40,
       ARRAY['city', 'neighborhood', 'professional', 'topic']),
      ('recommendations', 'Recommendations', 50,
       ARRAY['city', 'neighborhood', 'professional', 'topic'])
    ON CONFLICT (slug) DO NOTHING`);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'topics' });
};
