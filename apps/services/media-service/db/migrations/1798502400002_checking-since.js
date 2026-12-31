const TABLE = { schema: 'media', name: 'media_files' };

// When the row entered `checking`. The timer re-queues a row that waited too long.
exports.up = (pgm) => {
  pgm.addColumn(TABLE, { checking_since: { type: 'timestamptz' } });
};

exports.down = (pgm) => {
  pgm.dropColumn(TABLE, 'checking_since');
};
