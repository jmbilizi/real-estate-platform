import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

/** The real database through the real app. The bearer value is the account id. */
const id = (n: number): string => `0190a000-0000-7000-8000-0000000000${n}`;
const AUTHOR = id(31);
const OTHER = id(32);
const R1 = id(33);
const R2 = id(34);
const R3 = id(35);
const PLACE = 'md|place-moderation';

describe('reports', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places: { lookup: async () => ({ kind: 'found', placeKind: 'city', label: 'Place, MD' }) },
      introspection: {
        introspect: async (headers) =>
          headers.authorization === undefined
            ? { kind: 'signed-out' }
            : {
                kind: 'account',
                accountId: headers.authorization.replace('Bearer ', ''),
                roles: ['User'],
                emailConfirmed: true,
              },
      },
      contacts: { lookup: async () => new Map() },
      internalKey: () => 'k'.repeat(40),
    }),
  );
  const as = (account: string): [string, string] => ['Authorization', `Bearer ${account}`];
  const url = `/connect/places/${encodeURIComponent(PLACE)}`;
  const accounts = [AUTHOR, OTHER, R1, R2, R3];
  const clean = async (): Promise<void> => {
    await pool.query('DELETE FROM connect.posts WHERE place_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.reports WHERE reporter_id = ANY($1)', [accounts]);
    await pool.query('DELETE FROM connect.members WHERE account_id = ANY($1)', [accounts]);
    await pool.query('DELETE FROM connect.places WHERE place_key = $1', [PLACE]);
  };
  const post = async (title: string): Promise<string> =>
    (
      await app
        .post(`${url}/posts`)
        .set(...as(AUTHOR))
        .send({ topic: 'recommendations', title, body: 'Text.' })
    ).body.id;
  const reply = async (postId: string, by: string): Promise<string> =>
    (
      await app
        .post(`/connect/posts/${postId}/replies`)
        .set(...as(by))
        .send({ body: 'A reply.' })
    ).body.id;
  const report = (path: string, by: string, reason: string) =>
    app
      .post(path)
      .set(...as(by))
      .send({ reason });
  const feedOf = async (viewer: string): Promise<{ id: string; review: unknown }[]> =>
    (await app.get(`${url}/posts`).set(...as(viewer))).body.posts;

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await clean();
    const names = ['Ann B.', 'Otto C.', 'Rita D.', 'Rob E.', 'Ray F.'];
    for (const [index, account] of accounts.entries()) {
      await app
        .put(`${url}/membership`)
        .set(...as(account))
        .send({ publicName: names[index] });
    }
  });
  afterAll(async () => {
    await clean();
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM connect.posts WHERE place_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.reports WHERE reporter_id = ANY($1)', [accounts]);
  });

  it('hides a post after three accounts report it, and shows it to its author as under review', async () => {
    const postId = await post('Three');
    const path = `/connect/posts/${postId}/report`;
    expect((await report(path, R1, 'spam')).status).toBe(201);
    expect((await report(path, R2, 'other')).status).toBe(201);
    expect((await feedOf(OTHER)).map((p) => p.id)).toEqual([postId]);
    expect((await report(path, R3, 'danger')).status).toBe(201);

    expect(await feedOf(OTHER)).toEqual([]);
    const count = await app.get(`${url}/posts`).set(...as(OTHER));
    expect(count.body.place.postCount).toBe(0);
    const mine = await feedOf(AUTHOR);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ review: { state: 'under_review', reason: null } });
    const anonymous = await app.get(`${url}/posts`);
    expect(anonymous.body.posts).toEqual([]);
    expect(anonymous.body.place.postCount).toBe(0);
  });

  it('hides a post after one housing discrimination report', async () => {
    const postId = await post('Housing');
    await report(`/connect/posts/${postId}/report`, R1, 'housing_discrimination');
    expect(await feedOf(OTHER)).toEqual([]);
  });

  it('keeps a post for two reports', async () => {
    const postId = await post('Two');
    await report(`/connect/posts/${postId}/report`, R1, 'harassment');
    await report(`/connect/posts/${postId}/report`, R2, 'harassment');
    expect(await feedOf(OTHER)).toHaveLength(1);
  });

  it('refuses a second report, a report of own content and a report of hidden content', async () => {
    const postId = await post('Rules');
    const path = `/connect/posts/${postId}/report`;
    expect((await report(path, R1, 'spam')).status).toBe(201);
    expect((await report(path, R1, 'spam')).status).toBe(409);
    expect((await report(path, AUTHOR, 'spam')).status).toBe(403);
    await report(path, R2, 'housing_discrimination');
    expect((await report(path, R3, 'spam')).status).toBe(404);
  });

  it('counts three reporters who report at the same moment', async () => {
    const postId = await post('Race');
    const path = `/connect/posts/${postId}/report`;
    const results = await Promise.all([
      report(path, R1, 'spam'),
      report(path, R2, 'spam'),
      report(path, R3, 'spam'),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(await feedOf(OTHER)).toEqual([]);
    const { rows } = await pool.query(
      'SELECT count(*)::int AS n FROM connect.reports WHERE content_id = $1',
      [postId],
    );
    expect(rows[0].n).toBe(3);
  });

  it('hides a reply from the list and the count, and shows it to its author', async () => {
    const postId = await post('Replies');
    const replyId = await reply(postId, OTHER);
    await report(`/connect/replies/${replyId}/report`, R1, 'housing_discrimination');

    const theirs = await app.get(`/connect/posts/${postId}/replies`).set(...as(R2));
    expect(theirs.body.replies).toEqual([]);
    expect((await feedOf(R2))[0]).toMatchObject({ replyCount: 0 });
    const own = await app.get(`/connect/posts/${postId}/replies`).set(...as(OTHER));
    expect(own.body.replies[0]).toMatchObject({ id: replyId, review: { state: 'under_review' } });
  });

  it('hides the replies of a hidden post and refuses a new reply to it', async () => {
    const postId = await post('Parent');
    await reply(postId, OTHER);
    await report(`/connect/posts/${postId}/report`, R1, 'housing_discrimination');
    expect((await app.get(`/connect/posts/${postId}/replies`).set(...as(R2))).status).toBe(404);
    expect(
      (
        await app
          .post(`/connect/posts/${postId}/replies`)
          .set(...as(R2))
          .send({ body: 'Hello.' })
      ).status,
    ).toBe(404);
  });

  it('keeps a hidden post hidden after its author deletes it', async () => {
    const postId = await post('Gone');
    await report(`/connect/posts/${postId}/report`, R1, 'housing_discrimination');
    await app.delete(`/connect/posts/${postId}`).set(...as(AUTHOR));
    expect(await feedOf(OTHER)).toEqual([]);
  });

  it('keeps the replies of others readable after the erasure of a hidden post author', async () => {
    const postId = await post('Erased');
    await reply(postId, OTHER);
    await report(`/connect/posts/${postId}/report`, R1, 'housing_discrimination');
    await app.delete(`/internal/account/${AUTHOR}/data`).set('X-Internal-Key', 'k'.repeat(40));
    const feed = await feedOf(R2);
    expect(feed.map((p) => p.id)).toEqual([postId]);
    const list = await app.get(`/connect/posts/${postId}/replies`).set(...as(R2));
    expect(list.status).toBe(200);
    expect(list.body.replies).toHaveLength(1);
  });
});
