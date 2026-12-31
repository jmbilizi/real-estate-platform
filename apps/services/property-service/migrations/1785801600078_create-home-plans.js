exports.shorthands = undefined;

/**
 * Move plans (#1092).
 *
 * - `plan_task_templates`: the task list, as data. A new task, or a task that changes by state or by
 *   buy or rent, is a row and needs no release. `states` empty means every state. `intent` null means
 *   buy and rent. `service_slug` names a Services category by slug only. No foreign key and no copy
 *   of the category list: the Services API owns it. `source_url` is an official source. No row names
 *   a business or gives advice on price, contract terms or whether to buy.
 * - `home_plans`: one plan for each account and home. `home_id` is the home id of #386 (unit id, else
 *   property id), with no foreign key, as in `saved_homes`. A plan stays when its listing leaves the
 *   market. `stage` is null until the user sets it.
 * - `home_plan_tasks`: the state of a plan. A row with `template_id` holds a done or hidden mark on a
 *   template task and exists only after the user marks it. A row with a `title` is a task the user
 *   added.
 *
 * `account_id` has no foreign key: accounts live in account-service's database.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
const STAGES = "('looking', 'touring', 'under_contract', 'moving', 'settled')";

/** [id, stage, intent, states, position, title, sourceUrl, serviceSlug] */
const TASKS = [
  [
    'write-must-haves',
    'looking',
    null,
    [],
    10,
    'Write down what the home needs to have.',
    null,
    null,
  ],
  [
    'read-buyer-guide',
    'looking',
    'buy',
    [],
    20,
    'Read the official guide to buying a home.',
    'https://www.consumerfinance.gov/owning-a-home/',
    null,
  ],
  [
    'list-tour-questions',
    'touring',
    null,
    [],
    10,
    'Write the questions you want to ask at each tour.',
    null,
    null,
  ],
  [
    'photo-notes',
    'touring',
    null,
    [],
    20,
    'Take notes and photos of each home you tour.',
    null,
    null,
  ],
  [
    'ask-application-list',
    'touring',
    'rent',
    [],
    30,
    'Ask for the full application and fee list in writing.',
    null,
    null,
  ],
  [
    'book-inspection',
    'under_contract',
    'buy',
    [],
    10,
    'Book a home inspection.',
    null,
    'home-inspectors',
  ],
  [
    'read-disclosures',
    'under_contract',
    'buy',
    [],
    20,
    'Read the seller disclosures that you receive.',
    null,
    null,
  ],
  [
    'note-closing-date',
    'under_contract',
    'buy',
    [],
    30,
    'Write down the closing date and time.',
    null,
    null,
  ],
  [
    'arrange-home-insurance',
    'under_contract',
    'buy',
    [],
    40,
    'Arrange home insurance before closing day.',
    null,
    null,
  ],
  [
    'read-full-lease',
    'under_contract',
    'rent',
    [],
    10,
    'Read the whole lease before you sign.',
    null,
    null,
  ],
  [
    'note-move-in-date',
    'under_contract',
    'rent',
    [],
    20,
    'Write down the move-in date and the key pickup time.',
    null,
    null,
  ],
  ['book-movers', 'moving', null, [], 10, 'Book movers or a truck.', null, 'movers-logistics'],
  [
    'forward-mail',
    'moving',
    null,
    [],
    20,
    'Forward your mail to the new address.',
    'https://www.usps.com/manage/forward.htm',
    null,
  ],
  [
    'set-up-utilities',
    'moving',
    null,
    [],
    30,
    'Set up electricity, gas, water and internet for the move-in date.',
    null,
    null,
  ],
  [
    'license-address-md',
    'moving',
    null,
    ['MD'],
    40,
    'Update the address on your driver license.',
    'https://mva.maryland.gov',
    null,
  ],
  [
    'license-address-va',
    'moving',
    null,
    ['VA'],
    40,
    'Update the address on your driver license.',
    'https://www.dmv.virginia.gov',
    null,
  ],
  [
    'license-address-dc',
    'moving',
    null,
    ['DC'],
    40,
    'Update the address on your driver license.',
    'https://dmv.dc.gov',
    null,
  ],
  ['final-walkthrough', 'moving', 'buy', [], 50, 'Do the final walk-through.', null, null],
  [
    'move-in-photos',
    'moving',
    'rent',
    [],
    50,
    'Photograph each room when you get the keys.',
    null,
    null,
  ],
  [
    'clean-before-unpack',
    'settled',
    null,
    [],
    10,
    'Clean the home before you unpack.',
    null,
    'cleaning',
  ],
  [
    'update-accounts-address',
    'settled',
    null,
    [],
    20,
    'Update your address with your bank and your employer.',
    null,
    null,
  ],
  [
    'register-to-vote',
    'settled',
    null,
    [],
    30,
    'Update your voter registration.',
    'https://vote.gov',
    null,
  ],
  [
    'file-documents',
    'settled',
    null,
    [],
    40,
    'Keep your closing or lease papers in one place.',
    null,
    null,
  ],
];

exports.up = (pgm) => {
  pgm.createTable('plan_task_templates', {
    id: { type: 'text', primaryKey: true },
    stage: { type: 'text', notNull: true },
    intent: { type: 'text' },
    states: { type: 'text[]', notNull: true, default: '{}' },
    position: { type: 'integer', notNull: true, default: 0 },
    title: { type: 'text', notNull: true },
    detail: { type: 'text' },
    source_url: { type: 'text' },
    service_slug: { type: 'text' },
    active: { type: 'boolean', notNull: true, default: true },
  });
  pgm.addConstraint('plan_task_templates', 'plan_task_templates_check', {
    check: `stage IN ${STAGES} AND (intent IS NULL OR intent IN ('buy', 'rent'))
      AND id ~ '^[a-z][a-z0-9-]{0,62}$' AND btrim(title) <> '' AND char_length(title) <= 160
      AND (source_url IS NULL OR source_url ~ '^https://')`,
  });

  pgm.createTable('home_plans', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuidv7()') },
    account_id: { type: 'uuid', notNull: true },
    home_id: { type: 'uuid', notNull: true },
    intent: { type: 'text', notNull: true },
    state: { type: 'text', notNull: true },
    stage: { type: 'text' },
    move_date: { type: 'date' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('home_plans', 'home_plans_check', {
    check: `intent IN ('buy', 'rent') AND (stage IS NULL OR stage IN ${STAGES})`,
  });
  pgm.addConstraint('home_plans', 'home_plans_account_home_unique', {
    unique: ['account_id', 'home_id'],
  });
  pgm.createTrigger('home_plans', 'home_plans_set_updated_at', {
    when: 'BEFORE',
    operation: 'UPDATE',
    level: 'ROW',
    function: 'set_updated_at',
  });

  pgm.createTable('home_plan_tasks', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuidv7()') },
    plan_id: { type: 'uuid', notNull: true, references: 'home_plans', onDelete: 'CASCADE' },
    template_id: { type: 'text' },
    title: { type: 'text' },
    stage: { type: 'text' },
    done: { type: 'boolean', notNull: true, default: false },
    hidden: { type: 'boolean', notNull: true, default: false },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('home_plan_tasks', 'home_plan_tasks_check', {
    check: `(template_id IS NOT NULL AND title IS NULL AND stage IS NULL)
      OR (template_id IS NULL AND btrim(title) <> '' AND char_length(title) <= 120
          AND stage IN ${STAGES})`,
  });
  pgm.createIndex('home_plan_tasks', ['plan_id', 'template_id'], {
    name: 'uq_home_plan_tasks_template',
    unique: true,
    where: 'template_id IS NOT NULL',
  });
  pgm.createIndex('home_plan_tasks', 'plan_id', { name: 'idx_home_plan_tasks_plan' });

  for (const [id, stage, intent, states, position, title, sourceUrl, serviceSlug] of TASKS) {
    pgm.sql(
      `INSERT INTO plan_task_templates (id, stage, intent, states, position, title, source_url, service_slug)
       VALUES (${[id, stage, intent, null, position, title, sourceUrl, serviceSlug]
         .map((v, i) =>
           i === 3
             ? `'{${states.join(',')}}'`
             : v === null
               ? 'NULL'
               : typeof v === 'number'
                 ? v
                 : `'${v.replace(/'/g, "''")}'`,
         )
         .join(', ')})`,
    );
  }
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.dropTable('home_plan_tasks');
  pgm.dropTable('home_plans');
  pgm.dropTable('plan_task_templates');
};
