/** Reports and the review state of posts and replies (#1085). */
const CONTENT = [
  { schema: 'connect', name: 'posts' },
  { schema: 'connect', name: 'replies' },
];

exports.up = (pgm) => {
  for (const table of CONTENT) {
    pgm.addColumns(table, {
      // `under_review`: hidden from everyone but the author. `restored` and `removed`: a staff decision.
      review_state: { type: 'text' },
      review_reason: { type: 'text' },
      // When the content went under review. Staff read the oldest first.
      review_at: { type: 'timestamptz' },
    });
    pgm.addConstraint(table, `${table.name}_review_state_check`, {
      check: "review_state IN ('under_review', 'restored', 'removed')",
    });
  }
  pgm.createTable(
    { schema: 'connect', name: 'reports' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      content_kind: { type: 'text', notNull: true, check: "content_kind IN ('post', 'reply')" },
      content_id: { type: 'uuid', notNull: true },
      // Null after an account erasure.
      reporter_id: { type: 'uuid' },
      reason: { type: 'text', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  // One report of one content per account. A null reporter never collides.
  pgm.createIndex(
    { schema: 'connect', name: 'reports' },
    ['content_kind', 'content_id', 'reporter_id'],
    {
      unique: true,
    },
  );
  // Account erasure filters on the reporter.
  pgm.createIndex({ schema: 'connect', name: 'reports' }, ['reporter_id']);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'reports' });
  for (const table of CONTENT) {
    pgm.dropConstraint(table, `${table.name}_review_state_check`);
    pgm.dropColumns(table, ['review_state', 'review_reason', 'review_at']);
  }
};
