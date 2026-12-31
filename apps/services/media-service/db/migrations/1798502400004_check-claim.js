const TABLE = { schema: 'media', name: 'media_files' };

// A check claims the row before it works (a lease), and each claim counts one attempt.
exports.up = (pgm) => {
  pgm.addColumns(TABLE, {
    check_claimed_at: { type: 'timestamptz' },
    check_attempts: { type: 'integer', notNull: true, default: 0 },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns(TABLE, ['check_claimed_at', 'check_attempts']);
};
