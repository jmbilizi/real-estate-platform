const TABLE = { schema: 'media', name: 'media_files' };

// A new row starts as `uploading`: the browser has not sent the file yet.
exports.up = (pgm) => {
  pgm.alterColumn(TABLE, 'state', { default: 'uploading' });
  pgm.addColumn(TABLE, { rejection_reason: { type: 'text' } });
  // The clean-up reads old rows that are not `ready`.
  pgm.createIndex(TABLE, ['state', 'created_at']);
};

exports.down = (pgm) => {
  pgm.dropIndex(TABLE, ['state', 'created_at']);
  pgm.dropColumn(TABLE, 'rejection_reason');
  pgm.alterColumn(TABLE, 'state', { default: 'pending' });
};
