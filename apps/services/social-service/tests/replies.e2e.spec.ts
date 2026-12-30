import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

/** The real database through the real app. Only the services of other teams are fakes. */
const AUTHOR = '0190a000-0000-7000-8000-0000000000f1';
const NEIGHBOR = '0190a000-0000-7000-8000-0000000000f2';
const PLACE = 'md|place-replies';
let caller = AUTHOR;

describe('replies', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places: { lookup: async () => ({ kind: 'found', placeKind: 'city', label: 'Place, MD' }) },
      introspection: {
        introspect: async () => ({
          kind: 'account',
          accountId: caller,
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
    await pool.query('DELETE FROM connect.posts WHERE group_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.members WHERE account_id IN ($1, $2)', [
      AUTHOR,
      NEIGHBOR,
    ]);
    await pool.query('DELETE FROM connect.groups WHERE group_key = $1', [PLACE]);
  };

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await clean();
    for (const [account, name] of [
      [AUTHOR, 'Ann B.'],
      [NEIGHBOR, 'Ned C.'],
    ] as const) {
      caller = account;
      await app.put(`${url}/membership`).send({ publicName: name });
    }
    caller = AUTHOR;
  });
  afterAll(async () => {
    await clean();
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });

  const post = async (title: string): Promise<string> =>
    (await app.post(`${url}/posts`).send({ topic: 'recommendations', title, body: 'Text.' })).body
      .id;

  it('replies, moves the post up, edits and deletes', async () => {
    const older = await post('Older');
    const newer = await post('Newer');
    caller = NEIGHBOR;
    const reply = await app.post(`/connect/posts/${older}/replies`).send({ body: 'Agreed.' });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({ authorName: 'Ned C.', mine: true });

    const feed = await app.get(`${url}/posts`);
    expect(feed.body.posts.map((p: { id: string }) => p.id)).toEqual([older, newer]);
    expect(feed.body.posts[0].replyCount).toBe(1);

    const edited = await app.patch(`/connect/replies/${reply.body.id}`).send({ body: 'Agreed!' });
    expect(edited.body.body).toBe('Agreed!');
    const list = await app.get(`/connect/posts/${older}/replies`);
    expect(list.body.replies.map((r: { body: string }) => r.body)).toEqual(['Agreed!']);

    caller = AUTHOR;
    expect((await app.delete(`/connect/replies/${reply.body.id}`)).status).toBe(404);
    caller = NEIGHBOR;
    expect((await app.delete(`/connect/replies/${reply.body.id}`)).status).toBe(204);
    expect((await app.get(`/connect/posts/${older}/replies`)).body.replies).toEqual([]);
  });

  it('shows a deleted post that has replies as removed', async () => {
    caller = AUTHOR;
    const id = await post('Gone');
    caller = NEIGHBOR;
    await app.post(`/connect/posts/${id}/replies`).send({ body: 'Still here.' });
    caller = AUTHOR;
    expect((await app.delete(`/connect/posts/${id}`)).status).toBe(204);
    const shown = (await app.get(`${url}/posts`)).body.posts.find(
      (p: { id: string }) => p.id === id,
    );
    expect(shown).toMatchObject({
      removed: true,
      title: 'Post removed by its author',
      body: '',
      authorName: null,
    });
    expect((await app.post(`/connect/posts/${id}/replies`).send({ body: 'x' })).status).toBe(404);
  });

  it('takes no new reply in a closed group and keeps the old replies readable', async () => {
    caller = AUTHOR;
    const id = await post('Closing');
    caller = NEIGHBOR;
    expect((await app.post(`/connect/posts/${id}/replies`).send({ body: 'Before.' })).status).toBe(
      201,
    );
    await pool.query('UPDATE connect.groups SET is_open = false WHERE group_key = $1', [PLACE]);
    try {
      const refused = await app.post(`/connect/posts/${id}/replies`).send({ body: 'After.' });
      expect(refused.status).toBe(409);
      const read = await app.get(`/connect/posts/${id}/replies`);
      expect(read.body.replies.map((r: { body: string }) => r.body)).toEqual(['Before.']);
    } finally {
      await pool.query('UPDATE connect.groups SET is_open = true WHERE group_key = $1', [PLACE]);
    }
  });

  it('stops at 30 replies a day, deleted replies included', async () => {
    const id = await post('Busy');
    caller = NEIGHBOR;
    await pool.query('DELETE FROM connect.replies WHERE posted_by = $1', [NEIGHBOR]);
    for (let i = 0; i < 30; i++) {
      expect((await app.post(`/connect/posts/${id}/replies`).send({ body: `r${i}` })).status).toBe(
        201,
      );
    }
    expect((await app.post(`/connect/posts/${id}/replies`).send({ body: 'r31' })).status).toBe(429);
  });

  it('writes no reply for an account that erasure removed in between', async () => {
    const made = await pool.query(
      `INSERT INTO connect.posts (group_key, author_id, posted_by, topic, title, body)
       VALUES ($1, $2, NULL, 'recommendations', 'Late', 'Text.') RETURNING id`,
      [PLACE, AUTHOR],
    );
    const id = (made.rows[0] as { id: string }).id;
    caller = NEIGHBOR;
    const before = await pool.query('SELECT count(*)::int AS n FROM connect.replies');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [NEIGHBOR]);
      await client.query('DELETE FROM connect.members WHERE account_id = $1', [NEIGHBOR]);
      const pending = app
        .post(`/connect/posts/${id}/replies`)
        .send({ body: 'Late.' })
        .then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await client.query('COMMIT');
      expect((await pending).status).toBe(403);
    } finally {
      client.release();
    }
    const after = await pool.query('SELECT count(*)::int AS n FROM connect.replies');
    expect(after.rows[0]).toEqual(before.rows[0]);
    await app.put(`${url}/membership`).send({ publicName: 'Ned C.' });
  });

  it('erasure clears the author and the text of replies and leaves the others', async () => {
    await pool.query('DELETE FROM connect.replies WHERE posted_by = $1', [NEIGHBOR]);
    caller = AUTHOR;
    const id = await post('Erase');
    const mine = await app.post(`/connect/posts/${id}/replies`).send({ body: 'From the author.' });
    caller = NEIGHBOR;
    const theirs = await app
      .post(`/connect/posts/${id}/replies`)
      .send({ body: 'From a neighbor.' });
    const erase = await app
      .delete(`/internal/account/${AUTHOR}/data`)
      .set('X-Internal-Key', 'k'.repeat(40));
    expect(erase.status).toBe(200);
    const { rows } = await pool.query(
      'SELECT id, author_id, body FROM connect.replies WHERE id IN ($1, $2)',
      [mine.body.id, theirs.body.id],
    );
    const byId = new Map(
      (rows as { id: string; author_id: unknown; body: unknown }[]).map((r) => [r.id, r]),
    );
    expect(byId.get(mine.body.id)).toMatchObject({ author_id: null, body: null });
    expect(byId.get(theirs.body.id)).toMatchObject({
      author_id: NEIGHBOR,
      body: 'From a neighbor.',
    });
  });
});
