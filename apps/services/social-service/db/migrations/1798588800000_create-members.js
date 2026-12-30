/** Members, the places that exist for them, and who joined which place (#1084). */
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
  // A row exists only after a first join that property-service confirmed.
  pgm.createTable(
    { schema: 'connect', name: 'places' },
    {
      place_key: { type: 'text', primaryKey: true },
      kind: { type: 'text', notNull: true, check: "kind IN ('city', 'neighborhood')" },
      label: { type: 'text', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  pgm.createTable(
    { schema: 'connect', name: 'memberships' },
    {
      account_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'connect', name: 'members' },
        onDelete: 'CASCADE',
      },
      place_key: {
        type: 'text',
        notNull: true,
        references: { schema: 'connect', name: 'places' },
      },
      joined_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { primaryKey: ['account_id', 'place_key'] } },
  );
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'memberships' });
  pgm.dropTable({ schema: 'connect', name: 'places' });
  pgm.dropTable({ schema: 'connect', name: 'members' });
};
