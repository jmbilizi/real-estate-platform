/** Posts of a group (#1148). Erasure and deletion keep the row and clear the author and the text. */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'connect', name: 'posts' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      group_key: {
        type: 'text',
        notNull: true,
        references: { schema: 'connect', name: 'groups' },
      },
      // Null after an erasure or a deletion.
      author_id: { type: 'uuid' },
      // Who wrote the post, for the daily limit. A deletion keeps it. Only an erasure clears it.
      posted_by: { type: 'uuid' },
      topic: {
        type: 'text',
        notNull: true,
        references: { schema: 'connect', name: 'topics', column: 'slug' },
      },
      title: { type: 'text' },
      body: { type: 'text' },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      edited_at: { type: 'timestamptz' },
      last_activity_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      deleted_at: { type: 'timestamptz' },
    },
  );
  pgm.createIndex({ schema: 'connect', name: 'posts' }, ['group_key', 'last_activity_at', 'id']);
  pgm.createIndex({ schema: 'connect', name: 'posts' }, ['posted_by', 'created_at']);
  // Account erasure filters on the author.
  pgm.createIndex({ schema: 'connect', name: 'posts' }, ['author_id']);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'posts' });
};
