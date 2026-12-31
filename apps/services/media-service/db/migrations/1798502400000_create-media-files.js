const TABLE = { schema: 'media', name: 'media_files' };

// `purpose` and `state` are text with a format check, not enums. A new purpose for Homes, Services
// or Connect needs no migration. The contract lists the allowed values and the service enforces them.
const NAME_FORMAT = '^[a-z][a-z0-9_]{0,63}$';

exports.up = (pgm) => {
  pgm.createSchema('media', { ifNotExists: true });
  pgm.createTable(TABLE, {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    owner_account_id: { type: 'uuid', notNull: true },
    purpose: { type: 'text', notNull: true, check: `purpose ~ '${NAME_FORMAT}'` },
    state: { type: 'text', notNull: true, default: 'pending', check: `state ~ '${NAME_FORMAT}'` },
    content_type: { type: 'text', notNull: true },
    size_bytes: { type: 'bigint', notNull: true, check: 'size_bytes >= 0' },
    width: { type: 'integer', check: 'width > 0' },
    height: { type: 'integer', check: 'height > 0' },
    // The key of the stored file. Erasure keeps the row until the file is gone.
    storage_key: { type: 'text', notNull: true, unique: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    // Set when the file check ends. Null until then.
    checked_at: { type: 'timestamptz' },
  });
  pgm.createIndex(TABLE, ['owner_account_id', 'purpose']);
};

// `pgmigrations` lives in this schema, so migrate.js drops the schema after the last down.
exports.down = (pgm) => {
  pgm.dropTable(TABLE);
};
