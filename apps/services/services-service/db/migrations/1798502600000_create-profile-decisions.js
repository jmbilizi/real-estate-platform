exports.up = (pgm) => {
  pgm.addColumns(
    { schema: 'services', name: 'profiles' },
    {
      license_checked_on: { type: 'date' },
      license_register: { type: 'text' },
      // The license the check covers. A changed license no longer matches, so the check is not shown.
      license_checked_for: { type: 'text' },
    },
  );
  pgm.createTable(
    { schema: 'services', name: 'profile_decisions' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      // No foreign key: a row must outlive nothing but its own erase path.
      profile_id: { type: 'uuid', notNull: true },
      // The staff account. Null after that account is erased.
      actor_account_id: { type: 'uuid' },
      action: { type: 'text', notNull: true },
      reason: { type: 'text', notNull: true },
      from_state: { type: 'text', notNull: true },
      to_state: { type: 'text', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
    {
      constraints: {
        check: "action IN ('published','changes_requested','unpublished','license_checked')",
      },
    },
  );
  pgm.createIndex({ schema: 'services', name: 'profile_decisions' }, 'profile_id');
  // Append-only. Only the erase path of one account sets `services.erasing` for its transaction.
  pgm.sql(`
    CREATE FUNCTION services.profile_decisions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP <> 'TRUNCATE' AND current_setting('services.erasing', true) = 'on' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'services.profile_decisions is append-only';
    END $$;
    CREATE TRIGGER profile_decisions_append_only
      BEFORE UPDATE OR DELETE ON services.profile_decisions
      FOR EACH ROW EXECUTE FUNCTION services.profile_decisions_guard();
    CREATE TRIGGER profile_decisions_no_truncate
      BEFORE TRUNCATE ON services.profile_decisions
      FOR EACH STATEMENT EXECUTE FUNCTION services.profile_decisions_guard();
  `);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'profile_decisions' });
  pgm.sql('DROP FUNCTION IF EXISTS services.profile_decisions_guard()');
  pgm.dropColumns({ schema: 'services', name: 'profiles' }, [
    'license_checked_on',
    'license_register',
    'license_checked_for',
  ]);
};
