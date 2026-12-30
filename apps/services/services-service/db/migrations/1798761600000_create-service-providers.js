/**
 * The provider of Services (#1078): one per account, with a working copy (`draft`) and the last
 * approved copy (`published`). The categories of a provider are rows that point to
 * `service_categories`, one set for each copy. A category that staff close stays on the provider.
 */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'services', name: 'service_providers' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      // One provider per account. account-service owns the account, so there is no foreign key.
      account_id: { type: 'uuid', notNull: true, unique: true },
      status: { type: 'text', notNull: true, default: 'draft' },
      // Business name, about text, years, languages and places. Categories are in their own table.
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
        check:
          "status IN ('draft','pending_review','approved','rejected','unpublished') AND (published IS NOT NULL OR NOT is_public)",
      },
    },
  );

  pgm.createTable(
    { schema: 'services', name: 'service_provider_categories' },
    {
      provider_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_providers' },
        onDelete: 'CASCADE',
      },
      category_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_categories' },
      },
      // 'draft' is the working copy. 'published' is the approved copy.
      copy: { type: 'text', notNull: true },
    },
    {
      constraints: {
        primaryKey: ['provider_id', 'category_id', 'copy'],
        check: "copy IN ('draft','published')",
      },
    },
  );
  pgm.createIndex({ schema: 'services', name: 'service_provider_categories' }, 'category_id');

  pgm.createTable(
    { schema: 'services', name: 'service_provider_versions' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      provider_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_providers' },
        onDelete: 'CASCADE',
      },
      version: { type: 'integer', notNull: true },
      // The content as submitted, with its category ids. Staff review exactly this snapshot.
      content: { type: 'jsonb', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { unique: ['provider_id', 'version'] } },
  );
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'service_provider_versions' });
  pgm.dropTable({ schema: 'services', name: 'service_provider_categories' });
  pgm.dropTable({ schema: 'services', name: 'service_providers' });
};
