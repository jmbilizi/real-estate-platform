exports.up = (pgm) => {
  pgm.createSchema('services', { ifNotExists: true });
};

// `pgmigrations` lives in this schema, so migrate.js drops both after the runner is done.
exports.down = () => {};
