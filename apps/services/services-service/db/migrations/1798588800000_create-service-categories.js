/**
 * The catalog of Services categories. Staff change it through the API, so the migration only
 * starts it: a row that exists is never overwritten. The 13 categories and the work types of
 * PRD 5.1 are the first rows.
 *
 * Flags of the first rows: every category is open to consumers (PRD 5.1). No category is open to
 * providers until the provider application ships. `settlement_service` marks a category whose
 * providers do a real estate settlement service or sell one (RESPA, PRD 6.4): agents, lenders,
 * attorneys, inspectors, appraisers and insurance. A page shows the referral disclosure for it.
 * Staff change a flag with one call.
 */

const text = (value) => `'${value.replace(/'/g, "''")}'`;

// Work types of 'Home Maintenance & Repair': [slug, name, summary, icon, licence rule].
const HOME_WORK = [
  ['handyman', 'Handyman', 'Small repairs and fixes around the home.', 'wrench', 'optional'],
  [
    'heating-cooling',
    'Heating & Cooling',
    'Service and repair of heating and cooling systems.',
    'thermometer',
    'required',
  ],
  ['plumbing', 'Plumbing', 'Pipes, drains, fixtures and water heaters.', 'droplet', 'required'],
  ['electrical', 'Electrical', 'Wiring, outlets, lights and panels.', 'zap', 'required'],
  ['landscaping', 'Landscaping', 'Lawn, garden and yard care.', 'leaf', 'optional'],
  ['pest-control', 'Pest Control', 'Treatment and prevention of pests.', 'bug', 'required'],
  ['roofing', 'Roofing', 'Roof repair and replacement.', 'home', 'optional'],
];

// [slug, name, summary, icon, engagement model, licence rule, settlement service]
const ROOTS = [
  [
    'buyer-seller-agents',
    'Buyer & Seller Agents',
    'Ask an agent about buying or selling a home.',
    'users',
    'lead',
    'required',
    true,
  ],
  [
    'mortgage-finance',
    'Mortgage & Finance',
    'Ask a lender about pre-approval and rates.',
    'landmark',
    'lead',
    'required',
    true,
  ],
  [
    'real-estate-attorneys',
    'Real Estate Attorneys',
    'Ask an attorney to review a contract or a closing.',
    'scale',
    'lead',
    'required',
    true,
  ],
  [
    'home-inspectors',
    'Home Inspectors',
    'Book an inspection of a home.',
    'search',
    'booking',
    'required',
    true,
  ],
  [
    'appraisers',
    'Appraisers',
    'Book an appraisal of a home.',
    'clipboard',
    'booking',
    'required',
    true,
  ],
  ['cleaning', 'Cleaning', 'Book a cleaning for a home.', 'sparkles', 'booking', 'none', false],
  [
    'photographers-stagers',
    'Photographers & Stagers',
    'Book photos or staging for a listing.',
    'camera',
    'booking',
    'none',
    false,
  ],
  [
    'contractors-renovations',
    'Contractors & Renovations',
    'Describe a project and compare quotes.',
    'hammer',
    'quote',
    'required',
    false,
  ],
  [
    'movers-logistics',
    'Movers & Logistics',
    'Describe a move and compare quotes.',
    'truck',
    'quote',
    'optional',
    false,
  ],
  [
    'home-maintenance-repair',
    'Home Maintenance & Repair',
    'Book help with repairs and upkeep.',
    'tool',
    'booking',
    'optional',
    false,
  ],
  [
    'home-insurance-refinancing',
    'Home Insurance & Refinancing',
    'Ask about homeowners insurance or refinancing.',
    'shield',
    'lead',
    'required',
    true,
  ],
  [
    'property-tax-appeal-valuation',
    'Property Tax Appeal & Valuation',
    'Ask for a review of a tax assessment or a home value.',
    'calculator',
    'lead',
    'optional',
    false,
  ],
  [
    'explore-a-career',
    'Explore a Career',
    'Learn how to start a career in real estate.',
    'compass',
    'mentorship',
    'none',
    false,
  ],
];

exports.up = (pgm) => {
  pgm.createTable(
    { schema: 'services', name: 'service_categories' },
    {
      id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
      slug: { type: 'text', notNull: true, unique: true },
      name: { type: 'text', notNull: true },
      summary: { type: 'text', notNull: true },
      icon: { type: 'text', notNull: true, default: 'default' },
      sort_order: { type: 'integer', notNull: true, default: 0 },
      parent_id: { type: 'uuid', references: { schema: 'services', name: 'service_categories' } },
      engagement_model: { type: 'text', notNull: true },
      licence_rule: { type: 'text', notNull: true, default: 'none' },
      open_for_providers: { type: 'boolean', notNull: true, default: false },
      open_for_consumers: { type: 'boolean', notNull: true, default: false },
      settlement_service: { type: 'boolean', notNull: true, default: false },
      // Milliseconds, so that the JSON round trip of a version is exact.
      created_at: {
        type: 'timestamptz',
        notNull: true,
        default: pgm.func("date_trunc('milliseconds', clock_timestamp())"),
      },
      updated_at: {
        type: 'timestamptz',
        notNull: true,
        default: pgm.func("date_trunc('milliseconds', clock_timestamp())"),
      },
    },
    {
      constraints: {
        check: [
          "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 64",
          "engagement_model IN ('booking', 'lead', 'quote', 'mentorship')",
          "licence_rule IN ('none', 'optional', 'required')",
          'parent_id IS NULL OR parent_id <> id',
        ],
      },
    },
  );
  pgm.createIndex({ schema: 'services', name: 'service_categories' }, ['parent_id', 'sort_order']);

  const root = (r, i) =>
    `(${text(r[0])}, ${text(r[1])}, ${text(r[2])}, ${text(r[3])}, ${(i + 1) * 10}, ${text(r[4])}, ${text(r[5])}, ${r[6]}, true)`;
  pgm.sql(`
    INSERT INTO services.service_categories
      (slug, name, summary, icon, sort_order, engagement_model, licence_rule, settlement_service, open_for_consumers)
    VALUES
    ${ROOTS.map(root).join(',\n    ')}
    ON CONFLICT (slug) DO NOTHING;
  `);
  const child = (r, i) =>
    `(${text(r[0])}, ${text(r[1])}, ${text(r[2])}, ${text(r[3])}, ${(i + 1) * 10}, 'booking', ${text(r[4])}, true)`;
  pgm.sql(`
    INSERT INTO services.service_categories
      (slug, name, summary, icon, sort_order, engagement_model, licence_rule, open_for_consumers, parent_id)
    SELECT v.*, p.id FROM (VALUES
    ${HOME_WORK.map(child).join(',\n    ')}
    ) AS v(slug, name, summary, icon, sort_order, engagement_model, licence_rule, open_for_consumers)
    JOIN services.service_categories p ON p.slug = 'home-maintenance-repair'
    ON CONFLICT (slug) DO NOTHING;
  `);
};

exports.down = (pgm) => {
  pgm.dropTable({ schema: 'services', name: 'service_categories' });
};
