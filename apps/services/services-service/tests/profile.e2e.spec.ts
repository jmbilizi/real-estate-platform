import request from 'supertest';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool } from '../src/shared/db';

const KEY = 'k'.repeat(40);
const OWNER = '0190a000-0000-7000-8000-0000000000a1';
const OTHER = '0190a000-0000-7000-8000-0000000000a2';

/** The account id is the bearer value. "down" means account-service does not answer. */
const introspection: IntrospectionClient = {
  async introspect(headers) {
    const id = headers.authorization?.replace('Bearer ', '');
    if (id === 'down') return { kind: 'unavailable' };
    return id ? { kind: 'account', accountId: id, roles: ['User'] } : { kind: 'signed-out' };
  },
};

const body = {
  businessName: 'Acme Movers',
  about: 'We move homes.',
  categories: ['movers'],
  servicePlaces: ['md|bethesda'],
};

describe('owner profile on a real database', () => {
  const pool = createPool();
  const api = request(createApp({ pool, introspection, internalKey: () => KEY }));
  const as = (id: string): { Authorization: string } => ({ Authorization: `Bearer ${id}` });
  const wipe = (): Promise<unknown> =>
    pool.query('DELETE FROM services.profiles WHERE account_id = ANY($1)', [[OWNER, OTHER]]);

  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await pool.end();
  });

  const count = async (table: string): Promise<number> =>
    Number(
      ((await pool.query(`SELECT count(*) AS n FROM services.${table}`)).rows[0] as { n: string })
        .n,
    );

  it('creates, reads and edits one profile per account', async () => {
    expect((await api.get('/profiles/me').set(as(OWNER))).status).toBe(404);
    const created = await api.put('/profiles/me').set(as(OWNER)).send(body);
    expect(created.status).toBe(201);
    expect(created.body.state).toBe('draft');
    expect(created.body).not.toHaveProperty('accountId');
    const edited = await api
      .put('/profiles/me')
      .set(as(OWNER))
      .send({ ...body, about: 'New text.' });
    expect(edited.status).toBe(200);
    expect(edited.body.id).toBe(created.body.id);
    expect((await api.get('/profiles/me').set(as(OTHER))).status).toBe(404);
    expect(await count('profiles')).toBeGreaterThanOrEqual(1);
  });

  it('saves a place whose name has a space', async () => {
    const saved = await api
      .put('/profiles/me')
      .set(as(OWNER))
      .send({ ...body, servicePlaces: ['md|silver spring', 'dc|washington|capitol hill'] });
    expect(saved.status).toBeLessThan(300);
    const read = await api.get('/profiles/me').set(as(OWNER));
    expect(read.body.profile.servicePlaces).toEqual(
      expect.arrayContaining(['md|silver spring', 'dc|washington|capitol hill']),
    );
  });

  it('answers 401, 503 and 400', async () => {
    expect((await api.get('/profiles/me')).status).toBe(401);
    expect((await api.get('/profiles/me').set(as('down'))).status).toBe(503);
    const bad = await api
      .put('/profiles/me')
      .set(as(OWNER))
      .send({ ...body, preferredCustomers: 'x' });
    expect(bad.status).toBe(400);
  });

  it('locks a submitted profile and refuses a second submit', async () => {
    await api.put('/profiles/me').set(as(OWNER)).send(body);
    const submitted = await api.post('/profiles/me/submit').set(as(OWNER));
    expect(submitted.status).toBe(200);
    expect(submitted.body.state).toBe('submitted');
    expect((await api.put('/profiles/me').set(as(OWNER)).send(body)).status).toBe(409);
    expect((await api.post('/profiles/me/submit').set(as(OWNER))).status).toBe(409);
    expect((await api.post('/profiles/me/submit').set(as(OTHER))).status).toBe(404);
  });

  describe('a published profile', () => {
    const publish = async (): Promise<void> => {
      await api.put('/profiles/me').set(as(OWNER)).send(body);
      await api.post('/profiles/me/submit').set(as(OWNER));
      await pool.query(
        `UPDATE services.profiles SET state = 'published', is_public = true, published = draft
          WHERE account_id = $1`,
        [OWNER],
      );
    };
    const row = async (): Promise<{
      state: string;
      published: { about: string; categories: string[] };
    }> =>
      (
        await pool.query('SELECT state, published FROM services.profiles WHERE account_id = $1', [
          OWNER,
        ])
      ).rows[0] as never;

    it('goes back to submitted after a change of the about text; the public copy stays', async () => {
      await publish();
      const res = await api
        .put('/profiles/me')
        .set(as(OWNER))
        .send({ ...body, about: 'Changed.' });
      expect(res.body.state).toBe('submitted');
      expect(res.body.isPublic).toBe(true);
      expect((await row()).published.about).toBe('We move homes.');
    });

    it('stays published after a categories change when the license has all three fields', async () => {
      const full = { ...body, license: { type: 'Contractor', number: '12345', state: 'MD' } };
      await api.put('/profiles/me').set(as(OWNER)).send(full);
      await api.post('/profiles/me/submit').set(as(OWNER));
      await pool.query(
        `UPDATE services.profiles SET state = 'published', is_public = true, published = draft
          WHERE account_id = $1`,
        [OWNER],
      );
      const res = await api
        .put('/profiles/me')
        .set(as(OWNER))
        .send({ ...full, categories: ['cleaning'] });
      expect(res.body.state).toBe('published');
    });

    it.each([
      ['business name', { businessName: 'Other' }],
      ['license', { license: { type: 'Contractor' } }],
      ['website', { website: 'https://example.com' }],
    ])('goes back to submitted after a change of the %s', async (_name, patch) => {
      await publish();
      const res = await api
        .put('/profiles/me')
        .set(as(OWNER))
        .send({ ...body, ...patch });
      expect(res.body.state).toBe('submitted');
    });

    it('stays published after a change of categories only, and the change is public at once', async () => {
      await publish();
      const res = await api
        .put('/profiles/me')
        .set(as(OWNER))
        .send({ ...body, categories: ['movers', 'cleaning'] });
      expect(res.body.state).toBe('published');
      expect((await row()).published.categories).toEqual(['movers', 'cleaning']);
    });
  });

  it('erases the profile and its versions with the account', async () => {
    await api.put('/profiles/me').set(as(OWNER)).send(body);
    await api.post('/profiles/me/submit').set(as(OWNER));
    const versions = async (): Promise<number> =>
      Number(
        (
          (
            await pool.query(
              `SELECT count(*) AS n FROM services.profile_versions v
                 JOIN services.profiles p ON p.id = v.profile_id WHERE p.account_id = $1`,
              [OWNER],
            )
          ).rows[0] as { n: string }
        ).n,
      );
    expect(await versions()).toBe(1);
    const erase = (): request.Test =>
      api.delete(`/internal/account/${OWNER}/data`).set('X-Internal-Key', KEY);
    expect((await erase()).body).toEqual({ services: 1 });
    expect(await versions()).toBe(0);
    expect((await api.get('/profiles/me').set(as(OWNER))).status).toBe(404);
    expect((await erase()).body).toEqual({ services: 0 });
  });
});
