/** Staff decisions on reported content (#1150). The table is append-only. */
exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'connect', name: 'moderation_decisions' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      content_kind: { type: 'text', notNull: true, check: "content_kind IN ('post', 'reply')" },
      content_id: { type: 'uuid', notNull: true },
      group_key: { type: 'text', notNull: true },
      decision: { type: 'text', notNull: true, check: "decision IN ('restore', 'remove')" },
      reason: { type: 'text', notNull: true },
      // Null after an account erasure.
      actor_id: { type: 'uuid' },
      author_id: { type: 'uuid' },
      // The text at the time of the decision. A retention job clears it after one year.
      title: { type: 'text' },
      body: { type: 'text' },
      report_count: { type: 'integer', notNull: true },
      created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    },
  );
  pgm.createIndex({ schema: 'connect', name: 'moderation_decisions' }, [
    'content_kind',
    'content_id',
    'created_at',
  ]);
  pgm.createIndex({ schema: 'connect', name: 'moderation_decisions' }, ['author_id']);

  // Only the two functions below set `connect.audit_edit`, for their own transaction.
  pgm.sql(`
    CREATE FUNCTION connect.moderation_decisions_guard() RETURNS trigger AS $$
    BEGIN
      IF current_setting('connect.audit_edit', true) = 'on' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'connect.moderation_decisions is append-only';
    END;
    $$ LANGUAGE plpgsql`);
  pgm.sql(`
    CREATE TRIGGER moderation_decisions_append_only
      BEFORE UPDATE OR DELETE ON connect.moderation_decisions
      FOR EACH ROW EXECUTE FUNCTION connect.moderation_decisions_guard()`);
  pgm.sql(`
    CREATE FUNCTION connect.erase_decisions_of(account uuid) RETURNS void AS $$
    BEGIN
      PERFORM set_config('connect.audit_edit', 'on', true);
      UPDATE connect.moderation_decisions SET author_id = NULL, title = NULL, body = NULL
       WHERE author_id = account;
      UPDATE connect.moderation_decisions SET actor_id = NULL WHERE actor_id = account;
      PERFORM set_config('connect.audit_edit', 'off', true);
    END;
    $$ LANGUAGE plpgsql`);
  pgm.sql(`
    CREATE FUNCTION connect.purge_decision_text(older_than_days integer) RETURNS integer AS $$
    DECLARE cleared integer;
    BEGIN
      PERFORM set_config('connect.audit_edit', 'on', true);
      UPDATE connect.moderation_decisions SET title = NULL, body = NULL
       WHERE (title IS NOT NULL OR body IS NOT NULL)
         AND created_at < now() - make_interval(days => older_than_days);
      GET DIAGNOSTICS cleared = ROW_COUNT;
      PERFORM set_config('connect.audit_edit', 'off', true);
      RETURN cleared;
    END;
    $$ LANGUAGE plpgsql`);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'connect', name: 'moderation_decisions' });
  pgm.sql('DROP FUNCTION connect.erase_decisions_of(uuid)');
  pgm.sql('DROP FUNCTION connect.purge_decision_text(integer)');
  pgm.sql('DROP FUNCTION connect.moderation_decisions_guard()');
};
