/** Staff changes to groups and topics (#1241). Optimistic `revision` columns and an append-only audit. */
exports.up = (pgm) => {
  pgm.sql('ALTER TABLE connect.groups ADD COLUMN revision integer NOT NULL DEFAULT 1');
  pgm.sql('ALTER TABLE connect.topics ADD COLUMN revision integer NOT NULL DEFAULT 1');
  pgm.createTable(
    { schema: 'connect', name: 'catalog_audit' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      entity: { type: 'text', notNull: true, check: "entity IN ('group', 'topic')" },
      key: { type: 'text', notNull: true },
      action: { type: 'text', notNull: true, check: "action IN ('create', 'update')" },
      // Null after an account erasure.
      actor_id: { type: 'uuid' },
      old_values: { type: 'jsonb' },
      new_values: { type: 'jsonb', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  pgm.createIndex({ schema: 'connect', name: 'catalog_audit' }, ['entity', 'key', 'created_at']);
  pgm.sql(`
    CREATE FUNCTION connect.catalog_audit_guard() RETURNS trigger AS $$
    BEGIN
      IF current_setting('connect.audit_edit', true) = 'on' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'connect.catalog_audit is append-only';
    END;
    $$ LANGUAGE plpgsql`);
  pgm.sql(`
    CREATE TRIGGER catalog_audit_append_only
      BEFORE UPDATE OR DELETE ON connect.catalog_audit
      FOR EACH ROW EXECUTE FUNCTION connect.catalog_audit_guard()`);
  pgm.sql(`
    CREATE FUNCTION connect.erase_catalog_audit_of(account uuid) RETURNS void AS $$
    BEGIN
      PERFORM set_config('connect.audit_edit', 'on', true);
      UPDATE connect.catalog_audit SET actor_id = NULL WHERE actor_id = account;
      PERFORM set_config('connect.audit_edit', 'off', true);
    END;
    $$ LANGUAGE plpgsql`);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'catalog_audit' });
  pgm.sql('DROP FUNCTION connect.erase_catalog_audit_of(uuid)');
  pgm.sql('DROP FUNCTION connect.catalog_audit_guard()');
  pgm.sql('ALTER TABLE connect.topics DROP COLUMN revision');
  pgm.sql('ALTER TABLE connect.groups DROP COLUMN revision');
};
