import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

/** The real database through the real app. The bearer value is the account id. */
const id = (n: number): string => `0190a000-0000-7000-8000-0000000000${n}`;
const STAFF = id(61);
const STAFF2 = id(62);
const MEMBER = id(63);
const ROLES: Record<string, string[]> = {
  [STAFF]: ['Moderator'],
  [STAFF2]: ['Admin'],
  [MEMBER]: ['User'],
};
// The audit table is append-only, so each run uses new keys.
const RUN = Date.now().toString(36);
const GROUP = `catalog-group-${RUN}`;
const TOPIC = `catalog-topic-${RUN}`;
const CITY = 'md|place-catalog';

describe('staff catalog', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places: { lookup: async () => ({ kind: 'found', placeKind: 'city', label: 'Catalog, MD' }) },
      introspection: {
        introspect: async (headers) => {
          const account = (headers.authorization ?? '').replace('Bearer ', '');
          const roles = ROLES[account];
          return roles === undefined
            ? { kind: 'signed-out' }
            : { kind: 'account', accountId: account, roles, emailConfirmed: true };
        },
      },
      contacts: { lookup: async () => new Map() },
      internalKey: () => 'k'.repeat(40),
    }),
  );
  const as = (account: string): [string, string] => ['Authorization', `Bearer ${account}`];
  const clean = async (): Promise<void> => {
    await pool.query('DELETE FROM connect.posts WHERE group_key IN ($1, $2)', [GROUP, CITY]);
    await pool.query('DELETE FROM connect.members WHERE account_id = $1', [MEMBER]);
    await pool.query('DELETE FROM connect.groups WHERE group_key IN ($1, $2)', [GROUP, CITY]);
    await pool.query('DELETE FROM connect.topics WHERE slug = $1', [TOPIC]);
    await pool.query('SELECT connect.erase_catalog_audit_of(a) FROM unnest($1::uuid[]) a', [
      [STAFF, STAFF2],
    ]);
  };

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await clean();
  });
  afterAll(async () => {
    await clean();
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });

  it('adds a group and a topic, then a member joins and posts, with no code change', async () => {
    const group = await app
      .post('/connect/staff/groups')
      .set(...as(STAFF))
      .send({
        groupKey: GROUP,
        kind: 'professional',
        name: 'Catalog Test',
        summary: 'For a test.',
      });
    expect(group.status).toBe(201);
    expect(group.body).toMatchObject({ groupKey: GROUP, open: true, revision: 1, memberCount: 0 });
    const topic = await app
      .post('/connect/staff/topics')
      .set(...as(STAFF))
      .send({ slug: TOPIC, name: 'Catalog topic', kinds: ['professional'] });
    expect(topic.status).toBe(201);

    const listed = await app.get('/connect/groups');
    expect(listed.body.groups.map((g: { groupKey: string }) => g.groupKey)).toContain(GROUP);
    const detail = await app.get(`/connect/groups/${GROUP}`);
    expect(detail.body.topics.map((t: { slug: string }) => t.slug)).toContain(TOPIC);

    await app
      .put(`/connect/groups/${GROUP}/membership`)
      .set(...as(MEMBER))
      .send({ publicName: 'Mae M.' });
    const post = await app
      .post(`/connect/groups/${GROUP}/posts`)
      .set(...as(MEMBER))
      .send({ topic: TOPIC, title: 'Hello', body: 'First post.' });
    expect(post.status).toBe(201);
    expect(post.body.topic).toEqual({ slug: TOPIC, name: 'Catalog topic' });

    const staffList = await app.get('/connect/staff/groups').set(...as(STAFF));
    expect(
      staffList.body.groups.find((g: { groupKey: string }) => g.groupKey === GROUP),
    ).toMatchObject({
      memberCount: 1,
      postCount: 1,
    });
    const staffTopics = await app.get('/connect/staff/topics').set(...as(STAFF));
    expect(staffTopics.body.topics.find((t: { slug: string }) => t.slug === TOPIC)).toMatchObject({
      postCount: 1,
    });
  });

  it('refuses a wrong role and a signed-out caller', async () => {
    expect((await app.get('/connect/staff/groups').set(...as(MEMBER))).status).toBe(403);
    expect((await app.get('/connect/staff/groups')).status).toBe(401);
    const post = await app
      .post('/connect/staff/groups')
      .set(...as(MEMBER))
      .send({ groupKey: 'nope', kind: 'topic', name: 'No' });
    expect(post.status).toBe(403);
  });

  it('refuses a duplicate key and a place kind', async () => {
    const again = await app
      .post('/connect/staff/groups')
      .set(...as(STAFF))
      .send({ groupKey: GROUP, kind: 'professional', name: 'Again' });
    expect(again.status).toBe(409);
    const city = await app
      .post('/connect/staff/groups')
      .set(...as(STAFF))
      .send({ groupKey: 'some-city', kind: 'city', name: 'City' });
    expect(city.status).toBe(400);
    const slug = await app
      .post('/connect/staff/topics')
      .set(...as(STAFF))
      .send({ slug: TOPIC, name: 'Twice', kinds: ['city'] });
    expect(slug.status).toBe(409);
  });

  it('changes a group, gives 409 to the second of two edits, and audits each change', async () => {
    const change = (account: string, revision: number, name: string) =>
      app
        .patch(`/connect/staff/groups/${GROUP}`)
        .set(...as(account))
        .send({ revision, name });
    const [first, second] = await Promise.all([change(STAFF, 1, 'One'), change(STAFF2, 1, 'Two')]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const { rows } = await pool.query(
      'SELECT action, actor_id, old_values, new_values FROM connect.catalog_audit WHERE key = $1 ORDER BY created_at',
      [GROUP],
    );
    expect(rows.map((r: { action: string }) => r.action)).toEqual(['create', 'update']);
    const update = rows[1] as { old_values: { name: string }; new_values: { name: string } };
    expect(update.old_values.name).toBe('Catalog Test');
    expect(['One', 'Two']).toContain(update.new_values.name);

    const closed = await app
      .patch(`/connect/staff/groups/${GROUP}`)
      .set(...as(STAFF))
      .send({ revision: 2, open: false });
    expect(closed.body).toMatchObject({ open: false, revision: 3 });
    await pool.query('UPDATE connect.groups SET is_open = true WHERE group_key = $1', [GROUP]);
  });

  it('closes a place group but cannot rename it, and never deletes', async () => {
    await app
      .put(`/connect/groups/${encodeURIComponent(CITY)}/membership`)
      .set(...as(MEMBER))
      .send({ publicName: 'Mae M.' });
    const key = encodeURIComponent(CITY);
    const rename = await app
      .patch(`/connect/staff/groups/${key}`)
      .set(...as(STAFF))
      .send({ revision: 1, name: 'Renamed' });
    expect(rename.status).toBe(400);
    const close = await app
      .patch(`/connect/staff/groups/${key}`)
      .set(...as(STAFF))
      .send({ revision: 1, open: false });
    expect(close.body).toMatchObject({ kind: 'city', open: false });
    expect((await app.delete(`/connect/staff/groups/${key}`).set(...as(STAFF))).status).toBe(404);
    expect(
      (
        await app
          .patch('/connect/staff/groups/no-such')
          .set(...as(STAFF))
          .send({ revision: 1, open: false })
      ).status,
    ).toBe(404);
  });

  it('changes a topic and refuses a stale revision', async () => {
    const edit = await app
      .patch(`/connect/staff/topics/${TOPIC}`)
      .set(...as(STAFF))
      .send({ revision: 1, name: 'Renamed topic', kinds: ['professional', 'topic'], open: false });
    expect(edit.body).toMatchObject({ name: 'Renamed topic', open: false, revision: 2 });
    const stale = await app
      .patch(`/connect/staff/topics/${TOPIC}`)
      .set(...as(STAFF))
      .send({ revision: 1, open: true });
    expect(stale.status).toBe(409);
  });

  it('refuses an update and a delete of the audit table', async () => {
    await expect(pool.query("UPDATE connect.catalog_audit SET key = 'x'")).rejects.toThrow(
      /append-only/,
    );
    await expect(pool.query('DELETE FROM connect.catalog_audit')).rejects.toThrow(/append-only/);
  });
});
