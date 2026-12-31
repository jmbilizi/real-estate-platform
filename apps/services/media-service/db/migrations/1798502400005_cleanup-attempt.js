const TABLE = { schema: 'media', name: 'media_files' };

// When the clean-up last tried a row. A row that always fails goes to the back of the queue, so it
// cannot block the rows behind it.
exports.up = (pgm) => {
  pgm.addColumn(TABLE, { last_cleanup_attempt: { type: 'timestamptz' } });
};

exports.down = (pgm) => {
  pgm.dropColumn(TABLE, 'last_cleanup_attempt');
};
