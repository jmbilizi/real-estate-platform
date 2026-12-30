import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

/** Real Postgres. The service must have run `migrate.js`. */
describe('service categories on a real database', () => {
  const pool = createPool();
  const app = request(createApp({ pool }));
  afterAll(() => pool.end());

  const list = async (): Promise<{ slug: string; children: { slug: string }[] }[]> =>
    (await app.get('/services/categories')).body.categories;

  it('serves the consumer-open categories of PRD 5.1 in order, with their work types', async () => {
    const visible = await list();
    expect(visible.map((row) => row.slug)).toEqual([
      'cleaning',
      'photographers-stagers',
      'contractors-renovations',
      'movers-logistics',
      'home-maintenance-repair',
      'explore-a-career',
    ]);
    const maintenance = visible.find((row) => row.slug === 'home-maintenance-repair');
    expect(maintenance?.children.map((child) => child.slug)).toEqual([
      'handyman',
      'heating-cooling',
      'plumbing',
      'electrical',
      'landscaping',
      'pest-control',
      'roofing',
    ]);
  });

  it('holds all 13 categories, and keeps the referral categories closed to consumers', async () => {
    const { rows } = await pool.query(
      'SELECT count(*)::int AS roots, count(*) FILTER (WHERE open_for_consumers) AS open, ' +
        'bool_or(open_for_providers) AS providers FROM services.service_categories WHERE parent_id IS NULL',
    );
    expect(rows[0]).toEqual({ roots: 13, open: '6', providers: false });
  });

  it('sends a cache header and an ETag, and answers 304', async () => {
    const response = await app.get('/services/categories');
    expect(response.headers['cache-control']).toBe('public, max-age=60');
    const etag = String(response.headers['etag']);
    expect((await app.get('/services/categories').set('If-None-Match', etag)).status).toBe(304);
  });

  it('never overwrites a row that was changed when the seed SQL runs again', async () => {
    await pool.query(
      "UPDATE services.service_categories SET name = 'Home Cleaning' WHERE slug = 'cleaning'",
    );
    const statements: string[] = [];
    const pgm = new Proxy(
      { sql: (text: string): number => statements.push(text), func: String },
      { get: (target, key) => (key in target ? (target as never)[key] : () => undefined) },
    );
    require('../db/migrations/1798588800000_create-service-categories.js').up(pgm);
    for (const sql of statements.filter((text) => text.trimStart().startsWith('INSERT'))) {
      await pool.query(sql);
    }
    const { rows } = await pool.query(
      "SELECT name FROM services.service_categories WHERE slug = 'cleaning'",
    );
    expect(rows[0].name).toBe('Home Cleaning');
    await pool.query(
      "UPDATE services.service_categories SET name = 'Cleaning' WHERE slug = 'cleaning'",
    );
    expect(
      (await pool.query('SELECT count(*)::int AS n FROM services.service_categories')).rows[0].n,
    ).toBe(20);
  });
});
