import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

const AUTHOR = '0190a000-0000-7000-8000-0000000000e1';
const PLACE = 'md|place-topics';

describe('post topics and groups', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places: {
        lookup: async () => ({ kind: 'found', placeKind: 'city', label: 'Topic Place, MD' }),
      },
      introspection: {
        introspect: async () => ({
          kind: 'account',
          accountId: AUTHOR,
          roles: ['User'],
          emailConfirmed: true,
        }),
      },
      contacts: { lookup: async () => new Map() },
      internalKey: () => 'k'.repeat(40),
    }),
  );
  const url = `/connect/groups/${encodeURIComponent(PLACE)}`;
  const clean = async (): Promise<void> => {
    await pool.query('DELETE FROM connect.posts WHERE author_id = $1', [AUTHOR]);
    await pool.query('DELETE FROM connect.members WHERE account_id = $1', [AUTHOR]);
    await pool.query('DELETE FROM connect.groups WHERE group_key = $1', [PLACE]);
  };
  const input = { topic: 'recommendations', title: 'Topic test', body: 'Text.' };

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await clean();
    expect((await app.put(`${url}/membership`).send({ publicName: 'Tia T.' })).status).toBe(201);
  });
  afterAll(async () => {
    await clean();
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });
  afterEach(async () => {
    await pool.query(
      "UPDATE connect.topics SET is_open = true, kinds = ARRAY['city','neighborhood','professional','topic']",
    );
    await pool.query('UPDATE connect.groups SET is_open = true WHERE group_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.posts WHERE author_id = $1', [AUTHOR]);
  });

  it('refuses an unknown, a closed and a wrong-kind topic with 400', async () => {
    const post = (topic: string) => app.post(`${url}/posts`).send({ ...input, topic });
    expect((await post('no-such-topic')).status).toBe(400);
    await pool.query("UPDATE connect.topics SET is_open = false WHERE slug = 'moving-in'");
    expect((await post('moving-in')).status).toBe(400);
    await pool.query("UPDATE connect.topics SET kinds = ARRAY['topic'] WHERE slug = 'home-upkeep'");
    expect((await post('home-upkeep')).status).toBe(400);
    expect((await post('recommendations')).status).toBe(201);
  });

  it('refuses an edit to a bad topic and keeps the old topic', async () => {
    const created = await app.post(`${url}/posts`).send(input);
    await pool.query("UPDATE connect.topics SET is_open = false WHERE slug = 'moving-in'");
    const edit = await app.patch(`/connect/posts/${created.body.id}`).send({ topic: 'moving-in' });
    expect(edit.status).toBe(400);
    const ok = await app
      .patch(`/connect/posts/${created.body.id}`)
      .send({ topic: 'local-notices' });
    expect(ok.body.topic).toEqual({ slug: 'local-notices', name: 'Local notices' });
  });

  it('takes no new post in a closed group and stays readable', async () => {
    await app.post(`${url}/posts`).send(input);
    await pool.query('UPDATE connect.groups SET is_open = false WHERE group_key = $1', [PLACE]);
    const refused = await app.post(`${url}/posts`).send(input);
    expect(refused.status).toBe(409);
    const read = await app.get(`${url}/posts`);
    expect(read.body.group).toMatchObject({ open: false, postCount: 1 });
    expect(read.body.posts).toHaveLength(1);
  });

  it('posts in a professional group and reads an unknown slug as 404', async () => {
    const landlords = '/connect/groups/landlords';
    expect((await app.put(`${landlords}/membership`).send({})).status).toBe(201);
    const created = await app.post(`${landlords}/posts`).send(input);
    expect(created.status).toBe(201);
    const feed = await app.get(`${landlords}/posts`);
    expect(feed.body.group).toMatchObject({ groupKey: 'landlords', kind: 'professional' });
    expect(feed.body.posts).toHaveLength(1);
    expect((await app.get('/connect/groups/no-such-group/posts')).status).toBe(404);
    await app.delete(`${landlords}/membership`);
  });
});
