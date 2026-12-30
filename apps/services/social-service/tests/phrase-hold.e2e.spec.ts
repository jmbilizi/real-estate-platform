import request from 'supertest';
import { createApp } from '../src/app';
import { HOUSING_NOTICE, PERSONAL_NOTICE } from '../src/moderation/phrase-check';
import { createPool } from '../src/shared/db';

/** The real database through the real app. The bearer value is the account id. */
const id = (n: number): string => `0190a000-0000-7000-8000-0000000000${n}`;
const AUTHOR = id(51);
const OTHER = id(52);
const R1 = id(53);
const MOD = id(54);
const PLACE = 'md|place-phrase-hold';

describe('phrase hold', () => {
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
                roles: headers.authorization === `Bearer ${MOD}` ? ['Moderator'] : ['User'],
                emailConfirmed: true,
              },
      },
      contacts: { lookup: async () => new Map() },
      internalKey: () => 'k'.repeat(40),
    }),
  );
  const as = (account: string): [string, string] => ['Authorization', `Bearer ${account}`];
  const url = `/connect/places/${encodeURIComponent(PLACE)}`;
  const accounts = [AUTHOR, OTHER, R1, MOD];
  const create = (title: string, body = 'Text.') =>
    app
      .post(`${url}/posts`)
      .set(...as(AUTHOR))
      .send({ topic: 'recommendations', title, body });
  const feedOf = async (viewer: string): Promise<{ id: string; review: unknown }[]> =>
    (await app.get(`${url}/posts`).set(...as(viewer))).body.posts;
  const queue = async (): Promise<{ id: string; holdClasses: string[]; housing: boolean }[]> =>
    (await app.get('/connect/moderation/queue').set(...as(MOD))).body.items.filter(
      (item: { place: { placeKey: string } }) => item.place.placeKey === PLACE,
    );

  beforeAll(async () => {
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
    await pool.query('DELETE FROM connect.posts WHERE place_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.members WHERE account_id = ANY($1)', [accounts]);
    await pool.query('DELETE FROM connect.places WHERE place_key = $1', [PLACE]);
    const names = ['Ann B.', 'Otto C.', 'Rita D.', 'Mia G.'];
    for (const [index, account] of accounts.entries()) {
      await app
        .put(`${url}/membership`)
        .set(...as(account))
        .send({ publicName: names[index] });
    }
  });
  afterAll(async () => {
    await pool.query('DELETE FROM connect.posts WHERE place_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.reports WHERE reporter_id = ANY($1)', [accounts]);
    await pool.query('SELECT connect.erase_decisions_of(a) FROM unnest($1::uuid[]) a', [accounts]);
    await pool.query('DELETE FROM connect.members WHERE account_id = ANY($1)', [accounts]);
    await pool.query('DELETE FROM connect.places WHERE place_key = $1', [PLACE]);
    await pool.end();
    delete process.env['CONNECT_POSTING_ENABLED'];
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM connect.posts WHERE place_key = $1', [PLACE]);
    await pool.query('DELETE FROM connect.reports WHERE reporter_id = ANY($1)', [accounts]);
  });

  it('holds a post with a housing phrase, tells the author why and keeps the text', async () => {
    const created = await create('A rental', 'Nice unit. No kids allowed.');
    expect(created.status).toBe(201);
    expect(created.body.review).toEqual({ state: 'under_review', reason: HOUSING_NOTICE });
    expect(created.body.body).toBe('Nice unit. No kids allowed.');

    expect(await feedOf(OTHER)).toEqual([]);
    const count = await app.get(`${url}/posts`).set(...as(OTHER));
    expect(count.body.place.postCount).toBe(0);
    expect((await feedOf(AUTHOR))[0]).toMatchObject({ id: created.body.id });

    const items = await queue();
    expect(items[0]).toMatchObject({
      id: created.body.id,
      holdClasses: ['familial_status'],
      housing: true,
      reportCount: 0,
    });
    const stored = await pool.query('SELECT body FROM connect.posts WHERE id = $1', [
      created.body.id,
    ]);
    expect(stored.rows[0].body).toBe('Nice unit. No kids allowed.');
  });

  it('lets a clean post through and shows a housing question', async () => {
    const created = await create('Question', 'Is the building accessible?');
    expect(created.body.review).toBeNull();
    expect((await feedOf(OTHER)).map((p) => p.id)).toEqual([created.body.id]);
    expect(await queue()).toEqual([]);
  });

  it('holds personal details with the privacy notice', async () => {
    const created = await create('Plumber', 'Call 301-555-0142 for a good plumber.');
    expect(created.body.review).toEqual({ state: 'under_review', reason: PERSONAL_NOTICE });
    expect((await queue())[0]).toMatchObject({ holdClasses: ['personal_phone'], housing: false });
  });

  it('puts a housing hold before an older report of another reason', async () => {
    const older = (await create('Older', 'Fine text.')).body.id;
    for (const reporter of [R1, OTHER, MOD]) {
      await app
        .post(`/connect/posts/${older}/report`)
        .set(...as(reporter))
        .send({ reason: 'spam' });
    }
    const held = (await create('Newer', 'No Section 8.')).body.id;
    expect((await queue()).map((i) => i.id)).toEqual([held, older]);
  });

  it('shows a restored post and holds it again when an edit matches', async () => {
    const created = await create('Edit me', 'No kids.');
    const decision = await app
      .post(`/connect/moderation/post/${created.body.id}/decision`)
      .set(...as(MOD))
      .send({ decision: 'restore', reason: 'A building rule about a pool.' });
    expect(decision.status).toBe(200);
    expect((await feedOf(OTHER))[0]).toMatchObject({ id: created.body.id });

    const edited = await app
      .patch(`/connect/posts/${created.body.id}`)
      .set(...as(AUTHOR))
      .send({ body: 'Adults only.' });
    expect(edited.status).toBe(200);
    expect(edited.body.review).toMatchObject({ state: 'under_review' });
    expect(await feedOf(OTHER)).toEqual([]);

    const clean = await app
      .patch(`/connect/posts/${created.body.id}`)
      .set(...as(AUTHOR))
      .send({ body: 'Fine text.' });
    expect(clean.body.review).toMatchObject({ state: 'under_review' });
  });

  it('holds an edit into a matching text', async () => {
    const created = await create('Clean', 'Fine text.');
    const edited = await app
      .patch(`/connect/posts/${created.body.id}`)
      .set(...as(AUTHOR))
      .send({ title: 'Whites only' });
    expect(edited.body.review).toMatchObject({ state: 'under_review', reason: HOUSING_NOTICE });
    expect(await feedOf(OTHER)).toEqual([]);
    expect((await queue())[0]).toMatchObject({ holdClasses: ['race_color'] });
  });

  it('holds a reply, hides it from others and does not move the post up', async () => {
    const first = (await create('First', 'Fine text.')).body.id;
    const second = (await create('Second', 'Fine text.')).body.id;
    const held = await app
      .post(`/connect/posts/${first}/replies`)
      .set(...as(OTHER))
      .send({ body: 'Men only please.' });
    expect(held.status).toBe(201);
    expect(held.body.review).toEqual({ state: 'under_review', reason: HOUSING_NOTICE });
    const list = await app.get(`/connect/posts/${first}/replies`).set(...as(R1));
    expect(list.body.replies).toEqual([]);
    expect((await feedOf(R1)).map((p) => p.id)).toEqual([second, first]);
    expect((await queue())[0]).toMatchObject({ id: held.body.id, holdClasses: ['sex_gender'] });

    const edit = await app
      .post(`/connect/posts/${first}/replies`)
      .set(...as(OTHER))
      .send({ body: 'Thanks.' });
    const edited = await app
      .patch(`/connect/replies/${edit.body.id}`)
      .set(...as(OTHER))
      .send({ body: 'No immigrants.' });
    expect(edited.body.review).toMatchObject({ state: 'under_review' });
  });
});
