/** Members, groups, and who joined which group (#1084). */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'connect', name: 'members' },
    {
      account_id: { type: 'uuid', primaryKey: true },
      // The first name and the last initial. Null until the member adds one.
      public_name: { type: 'text' },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  // A city or neighborhood key is the place key of the listing data and holds `|`. Its row starts at
  // the first join that property-service confirmed. A professional or topic key is a slug.
  // Staff add those rows. The first rows come from this migration.
  pgm.createTable(
    { schema: 'connect', name: 'groups' },
    {
      group_key: { type: 'text', primaryKey: true },
      kind: {
        type: 'text',
        notNull: true,
        check: "kind IN ('city', 'neighborhood', 'professional', 'topic')",
      },
      name: { type: 'text', notNull: true },
      summary: { type: 'text', notNull: true, default: '' },
      sort_order: { type: 'integer', notNull: true, default: 0 },
      // A closed group takes no new join and no new post. It stays readable.
      is_open: { type: 'boolean', notNull: true, default: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  pgm.addConstraint({ schema: 'connect', name: 'groups' }, 'groups_key_shape', {
    check:
      "(kind IN ('city', 'neighborhood')) = (group_key LIKE '%|%') " +
      "AND (group_key LIKE '%|%' OR group_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$')",
  });
  pgm.sql(`
    INSERT INTO connect.groups (group_key, kind, name, summary, sort_order) VALUES
      ('aspiring-agents-dmv', 'professional', 'Aspiring Agents DMV',
       'For people who start a real estate career in DC, Maryland and Virginia. Share licensing steps and find mentors.', 10),
      ('contractor-network', 'professional', 'Contractor Network',
       'For contractors and trades. Share tips and local work.', 20),
      ('first-time-buyers', 'topic', 'First-Time Buyers',
       'Questions and tips for people who buy a first home.', 30),
      ('landlords', 'professional', 'Landlords',
       'For landlords. Share how you run rental homes and communities.', 40)
    ON CONFLICT (group_key) DO NOTHING`);
  pgm.createTable(
    { schema: 'connect', name: 'memberships' },
    {
      account_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'connect', name: 'members' },
        onDelete: 'CASCADE',
      },
      group_key: {
        type: 'text',
        notNull: true,
        references: { schema: 'connect', name: 'groups' },
      },
      joined_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { primaryKey: ['account_id', 'group_key'] } },
  );
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'memberships' });
  pgm.dropTable({ schema: 'connect', name: 'groups' });
  pgm.dropTable({ schema: 'connect', name: 'members' });
};
