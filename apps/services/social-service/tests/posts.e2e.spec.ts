import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

/** The real database through the real app. Only the services of other teams are fakes. */
const AUTHOR = '0190a000-0000-7000-8000-0000000000d1';
const READER = '0190a000-0000-7000-8000-0000000000d2';
const PLACE = 'md|place-posts';
let caller = AUTHOR;

describe('posts', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places: { lookup: async () => ({ kind: 'found', placeKind: 'city', label: 'Place, MD' }) },
      introspection: {
        introspect: async () =>
          caller === ''
            ? { kind: 'signed-out' }
            : { kind: 'account', accountId: caller, roles: ['User'], emailConfirmed: true },
      },
      contacts: { lookup: async () => new Map() },
      internalKey: () => 'k'.repeat(40),
    }),
  );
  const url = `/connect/groups/${encodeURIComponent(PLACE)}`;
  const clean = async (): Promise<void> => {
    await pool.query('DELETE FROM connect.posts WHERE group_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.members WHERE account_id IN ($1, $2)', [AUTHOR, READER]);
    await pool.query('DELETE FROM connect.groups WHERE group_key = $1', [PLACE]);
  };

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await clean();
    expect((await app.put(`${url}/membership`).send({ publicName: 'Ann B.' })).status).toBe(201);
  });
  afterAll(async () => {
    await clean();
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });

  it('posts, edits, reads and deletes', async () => {
    const input = { topic: 'recommendations', title: 'Good plumber', body: 'Call Sam.' };
    const created = await app.post(`${url}/posts`).send(input);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      authorName: 'Ann B.',
      mine: true,
      editedAt: null,
      topic: { slug: 'recommendations', name: 'Recommendations' },
    });

    const edited = await app.patch(`/connect/posts/${created.body.id}`).send({ title: 'Plumber' });
    expect(edited.body).toMatchObject({ title: 'Plumber', body: 'Call Sam.' });
    expect(edited.body.editedAt).not.toBeNull();

    caller = READER;
    const read = await app.get(`${url}/posts`);
    expect(read.body.group).toEqual({
      groupKey: PLACE,
      kind: 'city',
      name: 'Place, MD',
      open: true,
      postCount: 1,
    });
    expect(read.body.posts[0]).toMatchObject({ title: 'Plumber', mine: false });
    expect(JSON.stringify(read.body)).not.toContain(AUTHOR);
    expect((await app.delete(`/connect/posts/${created.body.id}`)).status).toBe(404);

    caller = '';
    const signedOut = await app.get(`${url}/posts`);
    expect(signedOut.body).toMatchObject({ posts: [], group: { postCount: 1 } });

    caller = AUTHOR;
    expect((await app.delete(`/connect/posts/${created.body.id}`)).status).toBe(204);
    expect((await app.get(`${url}/posts`)).body.posts).toEqual([]);
  });

  it('closes the edit window after 15 minutes', async () => {
    const created = await app
      .post(`${url}/posts`)
      .send({ topic: 'moving-in', title: 'Old', body: 'Old post.' });
    await pool.query(
      "UPDATE connect.posts SET created_at = now() - interval '16 minutes' WHERE id = $1",
      [created.body.id],
    );
    expect(
      (await app.patch(`/connect/posts/${created.body.id}`).send({ title: 'New' })).status,
    ).toBe(409);
  });

  it('pages the feed by newest activity with a stable cursor', async () => {
    await pool.query('DELETE FROM connect.posts WHERE group_key = $1', [PLACE]);
    for (const n of [1, 2, 3]) {
      const made = await app
        .post(`${url}/posts`)
        .send({ topic: 'local-notices', title: `Post ${n}`, body: 'Text.' });
      await pool.query(
        'UPDATE connect.posts SET last_activity_at = now() - make_interval(mins => $2), created_at = now() WHERE id = $1',
        [made.body.id, 10 - n],
      );
    }
    const first = await app.get(`${url}/posts?limit=2`);
    expect(first.body.posts.map((p: { title: string }) => p.title)).toEqual(['Post 3', 'Post 2']);
    const second = await app.get(`${url}/posts?limit=2&cursor=${first.body.nextCursor}`);
    expect(second.body.posts.map((p: { title: string }) => p.title)).toEqual(['Post 1']);
    expect(second.body.nextCursor).toBeNull();
  });

  it('stops at 5 posts a day', async () => {
    await pool.query('DELETE FROM connect.posts WHERE group_key = $1', [PLACE]);
    for (let i = 0; i < 5; i++) {
      expect(
        (await app.post(`${url}/posts`).send({ topic: 'local-notices', title: `P${i}`, body: 'x' }))
          .status,
      ).toBe(201);
    }
    const sixth = await app
      .post(`${url}/posts`)
      .send({ topic: 'local-notices', title: 'P6', body: 'x' });
    expect(sixth.status).toBe(429);
  });

  it('counts a deleted post toward the daily limit', async () => {
    const { rows } = await pool.query('SELECT id FROM connect.posts WHERE group_key = $1 LIMIT 1', [
      PLACE,
    ]);
    expect((await app.delete(`/connect/posts/${(rows[0] as { id: string }).id}`)).status).toBe(204);
    const again = await app
      .post(`${url}/posts`)
      .send({ topic: 'local-notices', title: 'P7', body: 'x' });
    expect(again.status).toBe(429);
  });

  it('answers 400 for a cursor that the service did not issue', async () => {
    expect((await app.get(`${url}/posts?cursor=garbage`)).status).toBe(400);
  });

  it('hides a post from a topic edit by another account, and lets the author delete with posting off', async () => {
    const made = await pool.query(
      `INSERT INTO connect.posts (group_key, author_id, posted_by, topic, title, body)
       VALUES ($1, $2, $2, 'moving-in', 'Mine', 'Text.') RETURNING id`,
      [PLACE, AUTHOR],
    );
    const created = { body: made.rows[0] as { id: string } };
    caller = READER;
    const stranger = await app.patch(`/connect/posts/${created.body.id}`).send({ topic: 'nope' });
    expect(stranger.status).toBe(404);
    caller = AUTHOR;
    delete process.env['CONNECT_POSTING_ENABLED'];
    try {
      expect((await app.delete(`/connect/posts/${created.body.id}`)).status).toBe(204);
    } finally {
      process.env['CONNECT_POSTING_ENABLED'] = 'true';
    }
  });

  it('writes no post for an account that erasure removed in between', async () => {
    caller = AUTHOR;
    expect((await app.put(`${url}/membership`).send({ publicName: 'Ann B.' })).status).toBeLessThan(
      300,
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [AUTHOR]);
      await client.query('DELETE FROM connect.members WHERE account_id = $1', [AUTHOR]);
      const before = await pool.query('SELECT count(*)::int AS n FROM connect.posts');
      const pending = app
        .post(`${url}/posts`)
        .send({ topic: 'moving-in', title: 'Late', body: 'Text.' })
        .then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await client.query('COMMIT');
      expect((await pending).status).toBe(403);
      const after = await pool.query('SELECT count(*)::int AS n FROM connect.posts');
      expect(after.rows[0]).toEqual(before.rows[0]);
    } finally {
      client.release();
    }
  });

  it('erasure removes the author and the text from posts', async () => {
    const erase = await app
      .delete(`/internal/account/${AUTHOR}/data`)
      .set('X-Internal-Key', 'k'.repeat(40));
    expect(erase.status).toBe(200);
    const { rows } = await pool.query(
      'SELECT author_id, title, body FROM connect.posts WHERE group_key = $1',
      [PLACE],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows as { author_id: unknown; title: unknown; body: unknown }[]) {
      expect(row).toEqual({ author_id: null, title: null, body: null });
    }
  });
});
