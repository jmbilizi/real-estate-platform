exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'services', name: 'service_requests' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      consumer_account_id: { type: 'uuid', notNull: true },
      // The profile id. No foreign key: erasing a professional must not touch a consumer's row.
      professional_id: { type: 'uuid', notNull: true },
      category: { type: 'text', notNull: true },
      home_id: { type: 'uuid' },
      // The home id, or '' when the brief has none. It lets one index cover both cases.
      home_key: { type: 'text', notNull: true, default: '' },
      state: { type: 'text', notNull: true, default: 'open' },
      // Personal text. Erasure deletes the row. Never copy these columns into the event table.
      consumer_name: { type: 'text', notNull: true },
      consumer_email: { type: 'text', notNull: true },
      address: { type: 'text' },
      facts: { type: 'jsonb', notNull: true },
      answers: { type: 'jsonb', notNull: true },
      notes: { type: 'text' },
      consent_version: { type: 'text', notNull: true },
      consented_at: { type: 'timestamptz', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { check: "state IN ('open','withdrawn')" } },
  );
  // One open request for the same consumer, professional, category and home.
  pgm.createIndex(
    { schema: 'services', name: 'service_requests' },
    ['consumer_account_id', 'professional_id', 'category', 'home_key'],
    { name: 'service_requests_one_open', unique: true, where: "state = 'open'" },
  );
  pgm.createIndex({ schema: 'services', name: 'service_requests' }, [
    'consumer_account_id',
    'created_at',
  ]);
  pgm.createIndex({ schema: 'services', name: 'service_requests' }, [
    'professional_id',
    'created_at',
  ]);

  pgm.createTable(
    { schema: 'services', name: 'service_request_events' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      request_id: { type: 'uuid', notNull: true },
      action: { type: 'text', notNull: true },
      from_state: { type: 'text' },
      to_state: { type: 'text', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    { constraints: { check: "action IN ('sent','withdrawn')" } },
  );
  pgm.createIndex({ schema: 'services', name: 'service_request_events' }, 'request_id');
  // Append-only. Only the erase path of one account sets `services.erasing` for its transaction.
  pgm.sql(`
    CREATE FUNCTION services.service_request_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP <> 'TRUNCATE' AND current_setting('services.erasing', true) = 'on' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'services.service_request_events is append-only';
    END $$;
    CREATE TRIGGER service_request_events_append_only
      BEFORE UPDATE OR DELETE ON services.service_request_events
      FOR EACH ROW EXECUTE FUNCTION services.service_request_events_guard();
    CREATE TRIGGER service_request_events_no_truncate
      BEFORE TRUNCATE ON services.service_request_events
      FOR EACH STATEMENT EXECUTE FUNCTION services.service_request_events_guard();
  `);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'service_request_events' });
  pgm.sql('DROP FUNCTION IF EXISTS services.service_request_events_guard()');
  pgm.dropTable({ schema: 'services', name: 'service_requests' });
};
