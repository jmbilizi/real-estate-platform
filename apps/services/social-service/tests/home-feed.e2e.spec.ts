import request from 'supertest';
import { createApp } from '../src/app';
import { createHomeFeedStore } from '../src/feed/store';
import { createPool } from '../src/shared/db';

/** The real database through the real app. Only the services of other teams are fakes. */
const ME = '0190a000-0000-7000-8000-0000000000e1';
const OTHER = '0190a000-0000-7000-8000-0000000000e2';
const NONE = '0190a000-0000-7000-8000-0000000000e3';
const A = 'feed-a';
const B = 'feed-b';
const C = 'feed-c';
let caller = ME;

describe('home feed', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places: { lookup: async () => ({ kind: 'unknown' }) },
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
  const clean = async (): Promise<void> => {
    await pool.query("DELETE FROM connect.posts WHERE group_key LIKE 'feed-%'");
    await pool.query('DELETE FROM connect.members WHERE account_id IN ($1, $2, $3)', [
      ME,
      OTHER,
      NONE,
    ]);
    await pool.query("DELETE FROM connect.groups WHERE group_key LIKE 'feed-%'");
  };
  /** A post written `hours` ago, by OTHER unless told. Returns the id. */
  const post = async (
    group: string,
    title: string,
    hours: number,
    extra: { state?: string; topic?: string; author?: string } = {},
  ): Promise<string> => {
    const { rows } = await pool.query(
      `INSERT INTO connect.posts (group_key, author_id, topic, title, body, created_at,
                                  last_activity_at, review_state)
       VALUES ($1, $2, $3, $4, 'Text.', now() - make_interval(hours => $5),
               now() - make_interval(hours => $5), $6) RETURNING id`,
      [group, extra.author ?? OTHER, extra.topic ?? 'moving-in', title, hours, extra.state ?? null],
    );
    return (rows[0] as { id: string }).id;
  };
  const titles = (res: request.Response): string[] =>
    res.body.posts.map((p: { title: string }) => p.title);

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await clean();
    for (const key of [A, B, C]) {
      await pool.query(
        "INSERT INTO connect.groups (group_key, kind, name) VALUES ($1, 'professional', $2)",
        [key, `Group ${key}`],
      );
    }
    for (const [id, name] of [
      [ME, 'Mia M.'],
      [OTHER, 'Otto O.'],
    ]) {
      await pool.query('INSERT INTO connect.members (account_id, public_name) VALUES ($1, $2)', [
        id,
        name,
      ]);
    }
    for (const [id, key] of [
      [ME, A],
      [ME, B],
      [OTHER, A],
      [OTHER, C],
    ]) {
      await pool.query('INSERT INTO connect.memberships (account_id, group_key) VALUES ($1, $2)', [
        id,
        key,
      ]);
    }
  });
  afterAll(async () => {
    await clean();
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });
  beforeEach(async () => {
    caller = ME;
    await pool.query("DELETE FROM connect.posts WHERE group_key LIKE 'feed-%'");
  });

  it('lists the posts of two joined groups, newest first, with the group of each', async () => {
    await post(A, 'a-old', 3);
    await post(B, 'b-new', 1);
    await post(A, 'a-mid', 2);
    await post(C, 'c-not-joined', 0);
    const res = await app.get('/connect/feed');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(titles(res)).toEqual(['b-new', 'a-mid', 'a-old']);
    expect(res.body.posts[0].group).toEqual({
      groupKey: B,
      kind: 'professional',
      name: `Group ${B}`,
    });
  });

  it('gives 401 signed out and an empty list to a member with no group', async () => {
    caller = '';
    expect((await app.get('/connect/feed')).status).toBe(401);
    caller = NONE;
    const res = await app.get('/connect/feed');
    expect(res.body).toEqual({ posts: [], nextCursor: null });
  });

  it('narrows to one joined group, and gives 404 for a group not joined or unknown', async () => {
    await post(A, 'a1', 2);
    await post(B, 'b1', 1);
    expect(titles(await app.get(`/connect/feed?group=${A}`))).toEqual(['a1']);
    const notJoined = await app.get(`/connect/feed?group=${C}`);
    const unknown = await app.get('/connect/feed?group=feed-nope');
    expect(notJoined.status).toBe(404);
    expect(notJoined.body).toEqual(unknown.body);
    expect((await app.get('/connect/feed?group=md%7Cbad%7C')).status).toBe(404);
    expect((await app.get('/connect/feed?cursor=garbage')).status).toBe(400);
  });

  it.each([
    '2026-13-45T25:61:61.000000Z',
    '2026-13-01T00:00:00.000000Z',
    '2026-02-30T00:00:00.000000Z',
    '0000-01-01T00:00:00.000000Z',
  ])('gives 400, not 500, for the cursor time %s, here and in the group feed', async (time) => {
    const cursor = Buffer.from(
      JSON.stringify([time, '0190a000-0000-7000-8000-0000000000aa']),
    ).toString('base64url');
    expect((await app.get(`/connect/feed?cursor=${cursor}`)).status).toBe(400);
    expect((await app.get(`/connect/groups/${A}/posts?cursor=${cursor}`)).status).toBe(400);
  });

  it('keeps the microseconds of a cursor that it issued', async () => {
    await post(A, 'p1', 1);
    await post(A, 'p2', 2);
    const first = await app.get('/connect/feed?limit=1');
    const [time] = JSON.parse(Buffer.from(first.body.nextCursor, 'base64url').toString());
    expect(time).toMatch(/\.\d{6}Z$/);
    expect(titles(await app.get(`/connect/feed?limit=1&cursor=${first.body.nextCursor}`))).toEqual([
      'p2',
    ]);
  });

  it('shows a held post to its author only', async () => {
    await post(A, 'held', 1, { state: 'under_review' });
    await post(A, 'shown', 2);
    expect(titles(await app.get('/connect/feed'))).toEqual(['shown']);
    caller = OTHER;
    const mine = await app.get('/connect/feed');
    expect(titles(mine)).toEqual(['held', 'shown']);
    expect(mine.body.posts[0].review).toMatchObject({ state: 'under_review' });
  });

  it('drops the posts of a group after a leave', async () => {
    await post(A, 'a1', 2);
    await post(B, 'b1', 1);
    expect((await app.delete(`/connect/groups/${B}/membership`)).status).toBeLessThan(300);
    try {
      expect(titles(await app.get('/connect/feed'))).toEqual(['a1']);
    } finally {
      await pool.query('INSERT INTO connect.memberships (account_id, group_key) VALUES ($1, $2)', [
        ME,
        B,
      ]);
    }
  });

  it('keeps the posts of a closed group and of a closed topic, as the group feed does', async () => {
    await post(B, 'closed-group', 1);
    await post(A, 'closed-topic', 2, { topic: 'local-notices' });
    await pool.query('UPDATE connect.groups SET is_open = false WHERE group_key = $1', [B]);
    await pool.query("UPDATE connect.topics SET is_open = false WHERE slug = 'local-notices'");
    try {
      expect(titles(await app.get('/connect/feed'))).toEqual(['closed-group', 'closed-topic']);
      expect(titles(await app.get(`/connect/groups/${B}/posts`))).toEqual(['closed-group']);
    } finally {
      await pool.query('UPDATE connect.groups SET is_open = true WHERE group_key = $1', [B]);
      await pool.query("UPDATE connect.topics SET is_open = true WHERE slug = 'local-notices'");
    }
  });

  it('does not repeat a post that a reply moved, and shows a moved post first on a new read', async () => {
    const p1 = await post(A, 'p1', 1);
    const p2 = await post(A, 'p2', 2);
    const p3 = await post(A, 'p3', 3);
    const first = await app.get('/connect/feed?limit=1');
    expect(titles(first)).toEqual(['p1']);
    // A reply to a post that the page gave: it moves up, so it is not repeated.
    expect((await app.post(`/connect/posts/${p1}/replies`).send({ body: 'Seen.' })).status).toBe(
      201,
    );
    // A reply to a post that no page gave yet: it moves up, so this pass skips it.
    expect((await app.post(`/connect/posts/${p3}/replies`).send({ body: 'Late.' })).status).toBe(
      201,
    );
    const second = await app.get(`/connect/feed?limit=1&cursor=${first.body.nextCursor}`);
    expect(titles(second)).toEqual(['p2']);
    expect(second.body.nextCursor).toBeNull();
    expect(titles(await app.get('/connect/feed'))).toEqual(['p3', 'p1', 'p2']);
    expect(p2).toBeDefined();
  });

  it('runs one query per page and plans an index scan for 20 groups and 10000 posts', async () => {
    await pool.query("DELETE FROM connect.memberships WHERE group_key LIKE 'feed-g%'");
    await pool.query("DELETE FROM connect.groups WHERE group_key LIKE 'feed-g%'");
    await pool.query(
      `INSERT INTO connect.groups (group_key, kind, name)
       SELECT 'feed-g' || n, 'professional', 'G' || n FROM generate_series(1, 20) n`,
    );
    await pool.query(
      `INSERT INTO connect.memberships (account_id, group_key)
       SELECT $1, 'feed-g' || n FROM generate_series(1, 20) n`,
      [ME],
    );
    await pool.query(
      `INSERT INTO connect.posts (group_key, author_id, topic, title, body, created_at,
                                  last_activity_at)
       SELECT 'feed-g' || (1 + n % 20), $1, 'moving-in', 'P' || n, 'Text.',
              now() - make_interval(secs => n), now() - make_interval(secs => n)
         FROM generate_series(1, 10000) n`,
      [OTHER],
    );
    await pool.query('ANALYZE connect.posts');
    const seen: { sql: string; values: unknown[] }[] = [];
    const store = createHomeFeedStore({
      query: (sql, values) => {
        seen.push({ sql, values: values ?? [] });
        return pool.query(sql, values);
      },
    });
    const page = await store.feed(ME, null, null, 20);
    expect(page.posts).toHaveLength(20);
    expect(seen).toHaveLength(1);
    const first = seen[0] as { sql: string; values: unknown[] };
    const plan = await pool.query(`EXPLAIN (ANALYZE, BUFFERS) ${first.sql}`, first.values);
    const text = (plan.rows as { 'QUERY PLAN': string }[]).map((r) => r['QUERY PLAN']).join('\n');
    console.log(text);
    expect(text).toMatch(/Index/);
    expect(text).not.toMatch(/Seq Scan on posts/);
    await pool.query("DELETE FROM connect.posts WHERE group_key LIKE 'feed-g%'");
    await pool.query("DELETE FROM connect.memberships WHERE group_key LIKE 'feed-g%'");
    await pool.query("DELETE FROM connect.groups WHERE group_key LIKE 'feed-g%'");
  });
});
