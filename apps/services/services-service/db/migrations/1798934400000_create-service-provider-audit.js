/**
 * The audit of staff decisions and credential checks (#1123). Rows are append-only. Only the
 * erase path of an account changes or deletes them: it sets `services.erasing` inside its own
 * transaction. The register of a check is a column of the credential, cleared with the check.
 */
exports.up = (pgm) => {
  pgm.addColumn(
    { schema: 'services', name: 'service_provider_credentials' },
    { check_register: { type: 'text' } },
  );

  pgm.createTable(
    { schema: 'services', name: 'service_provider_audit' },
    {
      id: { type: 'bigserial', primaryKey: true },
      provider_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_providers' },
        onDelete: 'CASCADE',
      },
      // Set to NULL when the staff account is erased.
      actor_account_id: { type: 'uuid' },
      action: {
        type: 'text',
        notNull: true,
        check: "action IN ('approve', 'reject', 'unpublish', 'check_credential')",
      },
      credential_id: { type: 'uuid' },
      detail: { type: 'jsonb', notNull: true, default: '{}' },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  pgm.createIndex({ schema: 'services', name: 'service_provider_audit' }, [
    'provider_id',
    'created_at',
  ]);

  // The erase path finds the rows of a staff account by this column.
  pgm.createIndex({ schema: 'services', name: 'service_provider_audit' }, 'actor_account_id');

  pgm.sql(`
    CREATE FUNCTION services.keep_provider_audit() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF current_setting('services.erasing', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'service_provider_audit is append-only';
      END IF;
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END
    $fn$;
    CREATE TRIGGER service_provider_audit_append_only BEFORE UPDATE OR DELETE
      ON services.service_provider_audit
      FOR EACH ROW EXECUTE FUNCTION services.keep_provider_audit();
  `);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'service_provider_audit' });
  pgm.sql('DROP FUNCTION services.keep_provider_audit() CASCADE');
  pgm.dropColumn({ schema: 'services', name: 'service_provider_credentials' }, 'check_register');
};
