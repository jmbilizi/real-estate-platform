import request from 'supertest';
import { createApp } from '../src/app';
import type { PlaceDirectory } from '../src/places/property-places';
import { createPool } from '../src/shared/db';

/** The real database through the real app. Only the services of other teams are fakes. */
const ACCOUNT = '0190a000-0000-7000-8000-0000000000b1';
const OTHER = '0190a000-0000-7000-8000-0000000000b2';
let caller = ACCOUNT;

const places: PlaceDirectory = {
  lookup: async (key) =>
    key.startsWith('md|place')
      ? { kind: 'found', placeKind: 'city', label: `Place ${key.slice(8)}, MD` }
      : { kind: 'unknown' },
};

describe('members', () => {
  const pool = createPool();
  const app = request(
    createApp({
      pool,
      places,
      introspection: {
        introspect: async () => ({ kind: 'account', accountId: caller, roles: ['User'] }),
      },
      contacts: {
        lookup: async () =>
          new Map([
            [
              ACCOUNT,
              { accountId: ACCOUNT, displayName: 'Jane Doe', email: null, emailConfirmed: true },
            ],
          ]),
      },
      internalKey: () => 'k'.repeat(40),
    }),
  );
  const join = (key: string) =>
    app.put(`/connect/places/${encodeURIComponent(key)}/membership`).send({});

  beforeAll(() =>
    pool.query('DELETE FROM connect.members WHERE account_id IN ($1, $2)', [ACCOUNT, OTHER]),
  );
  afterAll(async () => {
    await pool.query('DELETE FROM connect.members WHERE account_id IN ($1, $2)', [ACCOUNT, OTHER]);
    await pool.end();
  });

  it('joins, lists, stops at 20 places, and leaves', async () => {
    for (let i = 1; i <= 20; i++) expect((await join(`md|place${i}`)).status).toBe(201);
    expect((await join('md|place1')).status).toBe(200);
    expect((await join('md|place21')).status).toBe(409);
    expect((await join('md|nowhere')).status).toBe(404);

    const me = await app.get('/connect/me');
    expect(me.body.publicName).toBe('Jane D.');
    expect(me.body.places).toHaveLength(20);

    expect(
      (await app.delete(`/connect/places/${encodeURIComponent('md|place3')}/membership`)).status,
    ).toBe(204);
    expect(
      (await app.delete(`/connect/places/${encodeURIComponent('md|place3')}/membership`)).status,
    ).toBe(404);
    expect((await join('md|place21')).status).toBe(201);
  });

  it('keeps one public name for every place', async () => {
    caller = OTHER;
    expect((await join('md|place1')).status).toBe(201);
    expect((await app.get('/connect/me')).body.publicName).toBeNull();
    expect((await app.patch('/connect/me').send({ publicName: 'Sam T.' })).status).toBe(200);
    expect((await app.get('/connect/me')).body.publicName).toBe('Sam T.');
    caller = ACCOUNT;
  });

  it('erasure removes the member and the memberships', async () => {
    const erase = await app
      .delete(`/internal/account/${ACCOUNT}/data`)
      .set('X-Internal-Key', 'k'.repeat(40));
    expect(erase.body).toEqual({ connect: 1 });
    const left = await pool.query('SELECT 1 FROM connect.memberships WHERE account_id = $1', [
      ACCOUNT,
    ]);
    expect(left.rows).toHaveLength(0);
  });
});
