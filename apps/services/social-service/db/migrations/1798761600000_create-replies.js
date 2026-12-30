/** Replies to a post, one level deep (#1149). Erasure and deletion keep the row and clear the text. */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'connect', name: 'replies' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      post_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'connect', name: 'posts' },
        onDelete: 'CASCADE',
      },
      // Null after an erasure or a deletion.
      author_id: { type: 'uuid' },
      // Who wrote the reply, for the daily limit. A deletion keeps it. Only an erasure clears it.
      posted_by: { type: 'uuid' },
      body: { type: 'text' },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      edited_at: { type: 'timestamptz' },
      deleted_at: { type: 'timestamptz' },
    },
  );
  pgm.createIndex({ schema: 'connect', name: 'replies' }, ['post_id', 'created_at', 'id']);
  pgm.createIndex({ schema: 'connect', name: 'replies' }, ['posted_by', 'created_at']);
  // Account erasure filters on the author.
  pgm.createIndex({ schema: 'connect', name: 'replies' }, ['author_id']);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'replies' });
};
