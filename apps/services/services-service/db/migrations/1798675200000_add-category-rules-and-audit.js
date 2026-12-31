/**
 * The rules and the audit of staff changes to `service_categories`: one level of children only,
 * and one audit row for each create and change.
 */
exports.up = (pgm) => {
  // One level only. The advisory lock makes two concurrent changes of parents run one by one.
  pgm.sql(`
    CREATE FUNCTION services.check_category_parent() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
      PERFORM pg_advisory_xact_lock(hashtext('services.service_categories.parent'));
      IF EXISTS (SELECT 1 FROM services.service_categories WHERE id = NEW.parent_id AND parent_id IS NOT NULL) THEN
        RAISE EXCEPTION 'A parent category cannot have a parent.' USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM services.service_categories WHERE parent_id = NEW.id) THEN
        RAISE EXCEPTION 'A category with children cannot have a parent.' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END $fn$;
    CREATE TRIGGER service_categories_parent BEFORE INSERT OR UPDATE OF parent_id ON services.service_categories
      FOR EACH ROW EXECUTE FUNCTION services.check_category_parent();
  `);

  pgm.createTable(
    { schema: 'services', name: 'service_category_audit' },
    {
      id: { type: 'bigserial', primaryKey: true },
      category_id: {
        type: 'uuid',
        notNull: true,
        references: { schema: 'services', name: 'service_categories' },
      },
      // Set to NULL when the staff account is erased.
      actor_account_id: { type: 'uuid' },
      action: { type: 'text', notNull: true, check: "action IN ('create', 'update')" },
      changed_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
      old_values: { type: 'jsonb' },
      new_values: { type: 'jsonb', notNull: true },
    },
  );
  pgm.createIndex({ schema: 'services', name: 'service_category_audit' }, [
    'category_id',
    'changed_at',
  ]);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'service_category_audit' });
  pgm.sql('DROP FUNCTION services.check_category_parent() CASCADE');
};
