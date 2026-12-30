import request from 'supertest';
import { createApp } from '../src/app';
import { purgeDecisionText } from '../src/moderation/retention';
import { createPool } from '../src/shared/db';

/** The real database through the real app. The bearer value is the account id. */
const id = (n: number): string => `0190a000-0000-7000-8000-0000000000${n}`;
const AUTHOR = id(41);
const OTHER = id(42);
const R1 = id(43);
const R2 = id(44);
const R3 = id(45);
const MOD1 = id(46);
const MOD2 = id(47);
const PLACE = 'md|place-decisions';
const STAFF = new Set([MOD1, MOD2]);

describe('staff decisions', () => {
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
                roles: STAFF.has(headers.authorization.replace('Bearer ', ''))
                  ? ['Moderator']
                  : ['User'],
                emailConfirmed: true,
              },
      },
      contacts: { lookup: async () => new Map() },
      internalKey: () => 'k'.repeat(40),
    }),
  );
  const as = (account: string): [string, string] => ['Authorization', `Bearer ${account}`];
  const url = `/connect/places/${encodeURIComponent(PLACE)}`;
  const accounts = [AUTHOR, OTHER, R1, R2, R3, MOD1, MOD2];
  const wipe = async (): Promise<void> => {
    await pool.query('DELETE FROM connect.posts WHERE place_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.reports WHERE reporter_id = ANY($1)', [accounts]);
    await pool.query('SELECT connect.erase_decisions_of(a) FROM unnest($1::uuid[]) a', [accounts]);
    await pool.query('DELETE FROM connect.moderation_decisions WHERE false');
  };
  const post = async (by: string, title: string): Promise<string> =>
    (
      await app
        .post(`${url}/posts`)
        .set(...as(by))
        .send({ topic: 'recommendations', title, body: `Body of ${title}.` })
    ).body.id;
  const report = (postId: string, by: string, reason: string) =>
    app
      .post(`/connect/posts/${postId}/report`)
      .set(...as(by))
      .send({ reason });
  const decide = (
    kind: string,
    contentId: string,
    by: string,
    decision: string,
    reason = 'Checked.',
  ) =>
    app
      .post(`/connect/moderation/${kind}/${contentId}/decision`)
      .set(...as(by))
      .send({ decision, reason });
  const held = async (by: string, title: string, reason = 'housing_discrimination') => {
    const postId = await post(by, title);
    await report(postId, R1, reason);
    return postId;
  };
  const feedOf = async (
    viewer: string,
  ): Promise<{ id: string; title: string; review: unknown }[]> =>
    (await app.get(`${url}/posts`).set(...as(viewer))).body.posts;

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await wipe();
    await pool.query('DELETE FROM connect.members WHERE account_id = ANY($1)', [accounts]);
    await pool.query('DELETE FROM connect.places WHERE place_key = $1', [PLACE]);
    const names = ['Ann B.', 'Otto C.', 'Rita D.', 'Rob E.', 'Ray F.', 'Mia G.', 'Max H.'];
    for (const [index, account] of accounts.entries()) {
      await app
        .put(`${url}/membership`)
        .set(...as(account))
        .send({ publicName: names[index] });
    }
  });
  afterAll(async () => {
    await wipe();
    await pool.query('DELETE FROM connect.members WHERE account_id = ANY($1)', [accounts]);
    await pool.query('DELETE FROM connect.places WHERE place_key = $1', [PLACE]);
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });
  beforeEach(wipe);

  it('lists housing discrimination first, then oldest first, with counts and history', async () => {
    const oldSpam = await post(AUTHOR, 'Old spam');
    for (const by of [R1, R2, R3]) await report(oldSpam, by, 'spam');
    const newSpam = await post(AUTHOR, 'New spam');
    for (const by of [R1, R2, R3]) await report(newSpam, by, 'spam');
    const housing = await held(AUTHOR, 'Housing');

    const queue = await app.get('/connect/moderation/queue').set(...as(MOD1));
    expect(queue.status).toBe(200);
    expect(queue.body.items.map((i: { id: string }) => i.id)).toEqual([housing, oldSpam, newSpam]);
    expect(queue.body.items[0]).toMatchObject({
      kind: 'post',
      title: 'Housing',
      body: 'Body of Housing.',
      housing: true,
      reportCount: 1,
      reasons: { housing_discrimination: 1 },
      place: { placeKey: PLACE, label: 'Place, MD' },
      authorName: 'Ann B.',
      authorHistory: { removed: 0, restored: 0 },
    });
    expect(queue.body.items[1]).toMatchObject({ housing: false, reportCount: 3 });
    const page = await app.get('/connect/moderation/queue?limit=2').set(...as(MOD1));
    expect(page.body.items).toHaveLength(2);
    expect(page.body.nextOffset).toBe(2);

    await decide('post', housing, MOD1, 'remove');
    const next = await held(AUTHOR, 'Again');
    const again = await app.get('/connect/moderation/queue').set(...as(MOD1));
    expect(again.body.items.find((i: { id: string }) => i.id === next).authorHistory).toEqual({
      removed: 1,
      restored: 0,
    });
  });

  it('keeps the queue for staff', async () => {
    expect((await app.get('/connect/moderation/queue')).status).toBe(401);
    expect((await app.get('/connect/moderation/queue').set(...as(OTHER))).status).toBe(403);
    const postId = await held(AUTHOR, 'Closed');
    expect((await decide('post', postId, OTHER, 'restore')).status).toBe(403);
  });

  it('restores content and tells its author', async () => {
    const postId = await held(AUTHOR, 'Restore me');
    expect(await feedOf(OTHER)).toEqual([]);
    const result = await decide('post', postId, MOD1, 'restore', 'No rule broken.');
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      decision: 'restore',
      reason: 'No rule broken.',
      alreadyDecided: false,
    });
    expect((await feedOf(OTHER))[0]).toMatchObject({ id: postId, review: null });
    expect((await feedOf(AUTHOR))[0]).toMatchObject({
      review: { state: 'restored', reason: 'No rule broken.' },
    });
    const queue = await app.get('/connect/moderation/queue').set(...as(MOD1));
    expect(queue.body.items).toEqual([]);
    // More reports do not hide a restored post again.
    await report(postId, R2, 'housing_discrimination');
    expect(await feedOf(OTHER)).toHaveLength(1);
  });

  it('removes content, keeps the text in the audit row and tells its author', async () => {
    const postId = await held(AUTHOR, 'Remove me');
    await decide('post', postId, MOD1, 'remove', 'Housing discrimination.');
    expect(await feedOf(OTHER)).toEqual([]);
    expect((await feedOf(AUTHOR))[0]).toMatchObject({
      id: postId,
      title: 'Post removed by staff',
      body: '',
      review: { state: 'removed', reason: 'Housing discrimination.' },
    });
    const live = await pool.query('SELECT title, body FROM connect.posts WHERE id = $1', [postId]);
    expect(live.rows[0]).toEqual({ title: null, body: null });
    const audit = await pool.query(
      'SELECT decision, reason, actor_id, author_id, title, body, report_count FROM connect.moderation_decisions WHERE content_id = $1',
      [postId],
    );
    expect(audit.rows).toEqual([
      {
        decision: 'remove',
        reason: 'Housing discrimination.',
        actor_id: MOD1,
        author_id: AUTHOR,
        title: 'Remove me',
        body: 'Body of Remove me.',
        report_count: 1,
      },
    ]);
  });

  it('removes a reply and shows the decision to its author only', async () => {
    const postId = await post(AUTHOR, 'Parent');
    const reply = await app
      .post(`/connect/posts/${postId}/replies`)
      .set(...as(OTHER))
      .send({ body: 'A reply.' });
    await app
      .post(`/connect/replies/${reply.body.id}/report`)
      .set(...as(R1))
      .send({ reason: 'housing_discrimination' });
    expect((await decide('reply', reply.body.id, MOD1, 'remove')).status).toBe(200);
    const theirs = await app.get(`/connect/posts/${postId}/replies`).set(...as(R2));
    expect(theirs.body.replies).toEqual([]);
    const own = await app.get(`/connect/posts/${postId}/replies`).set(...as(OTHER));
    expect(own.body.replies[0]).toMatchObject({
      body: '',
      review: { state: 'removed', reason: 'Checked.' },
    });
    expect((await feedOf(R2))[0]).toMatchObject({ replyCount: 0 });
  });

  it('shows a staff removal with replies as removed by staff', async () => {
    const postId = await post(AUTHOR, 'Parent two');
    await app
      .post(`/connect/posts/${postId}/replies`)
      .set(...as(OTHER))
      .send({ body: 'Stays.' });
    await report(postId, R1, 'housing_discrimination');
    await decide('post', postId, MOD1, 'remove');
    expect((await feedOf(R2))[0]).toMatchObject({
      title: 'Post removed by staff',
      body: '',
      authorName: null,
      replyCount: 1,
    });
  });

  it('returns the first decision on a second call', async () => {
    const postId = await held(AUTHOR, 'Twice');
    await decide('post', postId, MOD1, 'remove', 'First.');
    const second = await decide('post', postId, MOD2, 'restore', 'Second.');
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({
      decision: 'remove',
      reason: 'First.',
      alreadyDecided: true,
    });
    const { rows } = await pool.query(
      'SELECT count(*)::int AS n FROM connect.moderation_decisions WHERE content_id = $1',
      [postId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('takes one decision when two staff decide at the same moment', async () => {
    const postId = await held(AUTHOR, 'Race');
    const [a, b] = await Promise.all([
      decide('post', postId, MOD1, 'remove', 'From one.'),
      decide('post', postId, MOD2, 'restore', 'From two.'),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.decision === 'remove' ? 'remove' : 'restore').toBe(
      b.body.decision === 'remove' ? 'remove' : 'restore',
    );
    expect([a.body.alreadyDecided, b.body.alreadyDecided].sort()).toEqual([false, true]);
    const { rows } = await pool.query(
      'SELECT count(*)::int AS n FROM connect.moderation_decisions WHERE content_id = $1',
      [postId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('refuses a decision on own content and on a report that staff made', async () => {
    const own = await held(MOD1, 'Staff post');
    expect((await decide('post', own, MOD1, 'restore')).status).toBe(403);
    expect((await decide('post', own, MOD2, 'restore')).status).toBe(200);

    const reported = await post(AUTHOR, 'Reported by staff');
    await report(reported, MOD1, 'housing_discrimination');
    const refused = await decide('post', reported, MOD1, 'remove');
    expect(refused.status).toBe(403);
    expect((await feedOf(OTHER)).map((p) => p.id)).not.toContain(reported);
    expect((await decide('post', reported, MOD2, 'remove')).status).toBe(200);
  });

  it('answers 404 for content that is not under review and 400 for a bad body', async () => {
    const postId = await post(AUTHOR, 'Fine');
    expect((await decide('post', postId, MOD1, 'remove')).status).toBe(404);
    expect((await decide('thing', postId, MOD1, 'remove')).status).toBe(404);
    const held1 = await held(AUTHOR, 'Held');
    const bad = await app
      .post(`/connect/moderation/post/${held1}/decision`)
      .set(...as(MOD1))
      .send({ decision: 'remove' });
    expect(bad.status).toBe(400);
  });

  it('is append-only, except for the erasure and the retention functions', async () => {
    const postId = await held(AUTHOR, 'Audit');
    await decide('post', postId, MOD1, 'remove');
    await expect(
      pool.query("UPDATE connect.moderation_decisions SET reason = 'x' WHERE content_id = $1", [
        postId,
      ]),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool.query('DELETE FROM connect.moderation_decisions WHERE content_id = $1', [postId]),
    ).rejects.toThrow(/append-only/);

    await pool.query(
      "INSERT INTO connect.moderation_decisions (content_kind, content_id, place_key, decision, reason, actor_id, author_id, title, body, report_count, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, now() - interval '400 days')",
      ['post', postId, PLACE, 'remove', 'Old.', MOD1, AUTHOR, 'Old title', 'Old body'],
    );
    expect(await purgeDecisionText(pool)).toBe(1);
    const { rows } = await pool.query(
      'SELECT reason, title, body FROM connect.moderation_decisions WHERE content_id = $1 ORDER BY created_at',
      [postId],
    );
    expect(rows[0]).toEqual({ reason: 'Old.', title: null, body: null });
    expect(rows[1]).toMatchObject({ title: 'Audit' });

    await app.delete(`/internal/account/${AUTHOR}/data`).set('X-Internal-Key', 'k'.repeat(40));
    const erased = await pool.query(
      'SELECT author_id, title, body, reason FROM connect.moderation_decisions WHERE content_id = $1',
      [postId],
    );
    expect(
      erased.rows.every(
        (r: { author_id: unknown; title: unknown; body: unknown }) =>
          r.author_id === null && r.title === null && r.body === null,
      ),
    ).toBe(true);
    expect(erased.rows).toHaveLength(2);
  });
});
