/** A staff decision on a service (#1228) writes to the audit of #1123, with the service id. */
exports.up = (pgm) => {
  pgm.addColumn(
    { schema: 'services', name: 'service_provider_audit' },
    { listing_id: { type: 'uuid' } },
  );
  pgm.createIndex({ schema: 'services', name: 'service_provider_audit' }, 'listing_id');
};

exports.down = (pgm) => {
  pgm.dropColumn({ schema: 'services', name: 'service_provider_audit' }, 'listing_id');
};
