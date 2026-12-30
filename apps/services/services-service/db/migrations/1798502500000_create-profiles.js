exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'services', name: 'profiles' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      // One profile per account. The account service owns the account, so there is no foreign key.
      account_id: { type: 'uuid', notNull: true, unique: true },
      state: { type: 'text', notNull: true, default: 'draft' },
      // The working copy the owner edits, and the last approved copy that the public reads.
      draft: { type: 'jsonb', notNull: true },
      published: { type: 'jsonb' },
      is_public: { type: 'boolean', notNull: true, default: false },
      staff_reason: { type: 'text' },
      submitted_at: { type: 'timestamptz' },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    {
      constraints: {
        check: "state IN ('draft','submitted','published','changes_requested','unpublished')",
      },
    },
  );
  pgm.createTable(
    { schema: 'services', name: 'profile_versions' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      profile_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'profiles' },
        onDelete: 'CASCADE',
      },
      version: { type: 'integer', notNull: true },
      // The content as submitted. Staff review exactly this snapshot.
      content: { type: 'jsonb', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { unique: ['profile_id', 'version'] } },
  );
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'profile_versions' });
  pgm.dropTable({ schema: 'services', name: 'profiles' });
};
