exports.shorthands = undefined;

/**
 * Buyer and agent messages on a lead (#1091).
 *
 * - `lead_messages`: one text per row. Append-only, like the other lead records. `assignment_id`
 *   names the assignment that was open at the send, so a new agent reads only the new assignment.
 * - `lead_message_state`: the read cursor of each side and the time the buyer ended the talk.
 *
 * The rows follow the retention of the lead and stay on an account erasure (#723).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable('lead_messages', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuidv7()') },
    lead_id: {
      type: 'uuid',
      notNull: true,
      references: 'listing_inquiries',
      onDelete: 'CASCADE',
    },
    assignment_id: { type: 'uuid', notNull: true, references: 'lead_assignments' },
    sender_role: { type: 'text', notNull: true },
    sender_account_id: { type: 'uuid', notNull: true },
    body: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('clock_timestamp()') },
  });
  pgm.addConstraint('lead_messages', 'lead_messages_check', {
    check: "sender_role IN ('buyer', 'agent') AND btrim(body) <> '' AND char_length(body) <= 2000",
  });
  pgm.createIndex('lead_messages', ['lead_id', 'created_at', 'id'], {
    name: 'idx_lead_messages_lead',
  });
  pgm.createIndex('lead_messages', 'assignment_id', { name: 'idx_lead_messages_assignment' });

  pgm.createTable('lead_message_state', {
    lead_id: {
      type: 'uuid',
      primaryKey: true,
      references: 'listing_inquiries',
      onDelete: 'CASCADE',
    },
    buyer_ended_at: { type: 'timestamptz' },
    buyer_read_at: { type: 'timestamptz' },
    agent_read_at: { type: 'timestamptz' },
  });

  // Same rule as `lead_notes`: an UPDATE, a TRUNCATE or a direct DELETE fails.
  pgm.createTrigger('lead_messages', 'lead_messages_append_only', {
    when: 'BEFORE',
    operation: ['UPDATE', 'DELETE'],
    level: 'ROW',
    function: 'lead_staff_rows_append_only',
  });
  pgm.createTrigger('lead_messages', 'lead_messages_no_truncate', {
    when: 'BEFORE',
    operation: 'TRUNCATE',
    level: 'STATEMENT',
    function: 'lead_staff_rows_append_only',
  });
};

/**
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = (pgm) => {
  pgm.dropTable('lead_message_state');
  pgm.dropTable('lead_messages');
};
