/**
 * The service page of a provider (#1225) and its offerings. Like a provider, a listing keeps a
 * working copy and the last approved copy. The text of each copy is jsonb. The offerings of each
 * copy are rows, so a later search reads prices without parsing jsonb. Money is an integer in cents.
 */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'services', name: 'service_listings' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      provider_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_providers' },
        onDelete: 'CASCADE',
      },
      // Fixed at creation. A service of another category is another service.
      category_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_categories' },
      },
      status: { type: 'text', notNull: true, default: 'draft' },
      // Title, description, expertise and place mode.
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
  pgm.createIndex({ schema: 'services', name: 'service_listings' }, 'provider_id');

  pgm.createTable(
    { schema: 'services', name: 'service_offerings' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      listing_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_listings' },
        onDelete: 'CASCADE',
      },
      // 'draft' is the working copy. 'published' is the approved copy.
      copy: { type: 'text', notNull: true },
      position: { type: 'integer', notNull: true },
      name: { type: 'text', notNull: true },
      description: { type: 'text', notNull: true },
      included: { type: 'jsonb', notNull: true, default: '[]' },
      duration_minutes: { type: 'integer' },
      price_type: { type: 'text', notNull: true },
      amount_cents: { type: 'bigint' },
      currency: { type: 'text', notNull: true, default: 'USD' },
    },
    {
      constraints: {
        unique: ['listing_id', 'copy', 'position'],
        check:
          "copy IN ('draft','published') AND price_type IN ('fixed','per_hour','from','quote','free') AND currency = 'USD' AND (duration_minutes IS NULL OR duration_minutes BETWEEN 5 AND 1440) AND ((price_type IN ('fixed','per_hour','from') AND amount_cents IS NOT NULL AND amount_cents > 0) OR (price_type IN ('quote','free') AND amount_cents IS NULL))",
      },
    },
  );
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'service_offerings' });
  pgm.dropTable({ schema: 'services', name: 'service_listings' });
};
