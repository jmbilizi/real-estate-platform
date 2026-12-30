import request from 'supertest';
import { createApp } from '../src/app';
import { createTopicsStore } from '../src/topics/store';
import { createPool } from '../src/shared/db';

describe('topics', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places: {
        lookup: async (key) =>
          key === 'md|unjoined'
            ? { kind: 'found', placeKind: 'city', label: 'Unjoined, MD' }
            : { kind: 'unknown' },
      },
      introspection: { introspect: async () => ({ kind: 'signed-out' }) },
    }),
  );
  afterAll(() => pool.end());
  afterEach(() =>
    pool.query(
      "UPDATE connect.topics SET is_open = true, kinds = ARRAY['city','neighborhood','professional','topic']",
    ),
  );

  it('seeds the five topics in order and needs no sign-in', async () => {
    const response = await app.get('/connect/topics');
    expect(response.status).toBe(200);
    expect(response.body.topics.map((t: { slug: string }) => t.slug)).toEqual([
      'home-upkeep',
      'moving-in',
      'local-notices',
      'buying-renting-questions',
      'recommendations',
    ]);
    expect(response.body.topics[3]).toEqual({
      slug: 'buying-renting-questions',
      name: 'Buying and renting questions',
    });
  });

  it('leaves out a closed topic and a topic that the kind does not use', async () => {
    await pool.query("UPDATE connect.topics SET is_open = false WHERE slug = 'moving-in'");
    await pool.query(
      "UPDATE connect.topics SET kinds = ARRAY['city'] WHERE slug = 'local-notices'",
    );
    const all = await app.get('/connect/topics');
    expect(all.body.topics.map((t: { slug: string }) => t.slug)).not.toContain('moving-in');
    const topic = await app.get('/connect/topics?kind=topic');
    expect(topic.body.topics.map((t: { slug: string }) => t.slug)).not.toContain('local-notices');
    const city = await app.get('/connect/topics?kind=city');
    expect(city.body.topics.map((t: { slug: string }) => t.slug)).toContain('local-notices');
  });

  it('usable answers null for an unknown, a closed and a wrong-kind topic', async () => {
    const store = createTopicsStore(pool);
    expect(await store.usable('recommendations', 'city')).toEqual({
      slug: 'recommendations',
      name: 'Recommendations',
    });
    expect(await store.usable('no-such-topic', 'city')).toBeNull();
    await pool.query("UPDATE connect.topics SET is_open = false WHERE slug = 'moving-in'");
    expect(await store.usable('moving-in', 'city')).toBeNull();
    await pool.query("UPDATE connect.topics SET kinds = ARRAY['city'] WHERE slug = 'home-upkeep'");
    expect(await store.usable('home-upkeep', 'professional')).toBeNull();
    expect(await store.usable('home-upkeep', 'city')).not.toBeNull();
  });

  it('refuses a bad topic row at the database', async () => {
    await expect(
      pool.query(
        "INSERT INTO connect.topics (slug, name, kinds) VALUES ('Bad Slug', 'x', ARRAY['city'])",
      ),
    ).rejects.toThrow();
    await expect(
      pool.query(
        "INSERT INTO connect.topics (slug, name, kinds) VALUES ('ok-slug', 'x', ARRAY['mars'])",
      ),
    ).rejects.toThrow();
  });

  it('reads a group with its open topics, and a place nobody joined with no row written', async () => {
    await pool.query("UPDATE connect.topics SET is_open = false WHERE slug = 'moving-in'");
    await pool.query(
      "UPDATE connect.topics SET kinds = ARRAY['city'] WHERE slug = 'local-notices'",
    );
    const group = await app.get('/connect/groups/landlords');
    expect(group.status).toBe(200);
    expect(group.body).toMatchObject({ groupKey: 'landlords', kind: 'professional', open: true });
    const slugs = group.body.topics.map((t: { slug: string }) => t.slug);
    expect(slugs).toEqual(['home-upkeep', 'buying-renting-questions', 'recommendations']);

    const city = await app.get(`/connect/groups/${encodeURIComponent('md|unjoined')}`);
    expect(city.status).toBe(200);
    expect(city.body.topics.map((t: { slug: string }) => t.slug)).toContain('local-notices');
    const rows = await pool.query("SELECT 1 FROM connect.groups WHERE group_key = 'md|unjoined'");
    expect(rows.rowCount).toBe(0);
    expect((await app.get('/connect/groups/no-such-group')).status).toBe(404);
    expect((await app.get(`/connect/groups/${encodeURIComponent('md|other')}`)).status).toBe(404);
  });
});
