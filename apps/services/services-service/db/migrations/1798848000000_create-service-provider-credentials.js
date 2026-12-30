/**
 * Credentials of a provider (#1216), one row for each credential and category. A licence for one
 * category proves nothing about another one. Staff fill the check columns (#1123). A change of the
 * credential clears them.
 */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'services', name: 'service_provider_credentials' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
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
      kind: { type: 'text', notNull: true },
      type: { type: 'text', notNull: true },
      number: { type: 'text', notNull: true },
      state: { type: 'text' },
      expires_on: { type: 'date' },
      check_result: { type: 'text' },
      checked_at: { type: 'timestamptz' },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    {
      constraints: {
        check:
          "kind IN ('licence','insurance','certification') AND (check_result IS NULL OR check_result IN ('valid','invalid')) AND ((check_result IS NULL) = (checked_at IS NULL))",
      },
    },
  );
  pgm.createIndex({ schema: 'services', name: 'service_provider_credentials' }, [
    'provider_id',
    'category_id',
  ]);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'service_provider_credentials' });
};
