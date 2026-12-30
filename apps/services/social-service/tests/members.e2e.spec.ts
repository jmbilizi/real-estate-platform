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
    app.put(`/connect/groups/${encodeURIComponent(key)}/membership`).send({});

  beforeAll(() =>
    pool.query('DELETE FROM connect.members WHERE account_id IN ($1, $2)', [ACCOUNT, OTHER]),
  );
  afterAll(async () => {
    await pool.query('DELETE FROM connect.members WHERE account_id IN ($1, $2)', [ACCOUNT, OTHER]);
    await pool.end();
  });

  it('joins, lists, stops at 20 groups, and leaves', async () => {
    for (let i = 1; i <= 20; i++) expect((await join(`md|place${i}`)).status).toBe(201);
    expect((await join('md|place1')).status).toBe(200);
    expect((await join('md|place21')).status).toBe(409);
    expect((await join('md|nowhere')).status).toBe(404);

    const me = await app.get('/connect/me');
    expect(me.body.publicName).toBe('Jane D.');
    expect(me.body.groups).toHaveLength(20);

    expect(
      (await app.delete(`/connect/groups/${encodeURIComponent('md|place3')}/membership`)).status,
    ).toBe(204);
    expect(
      (await app.delete(`/connect/groups/${encodeURIComponent('md|place3')}/membership`)).status,
    ).toBe(404);
    expect((await join('md|place21')).status).toBe(201);
  });

  it('keeps one public name for every group', async () => {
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

  it('lists the open groups, joins one and refuses a closed one', async () => {
    const list = await app.get('/connect/groups');
    expect(list.status).toBe(200);
    const keys = list.body.groups.map((g: { groupKey: string }) => g.groupKey);
    expect(keys).toEqual(
      expect.arrayContaining(['aspiring-agents-dmv', 'contractor-network', 'first-time-buyers']),
    );
    expect(Object.keys(list.body.groups[0]).sort()).toEqual([
      'groupKey',
      'kind',
      'name',
      'summary',
    ]);

    caller = OTHER;
    await pool.query('DELETE FROM connect.memberships WHERE account_id = $1', [OTHER]);
    const joined = await app.put('/connect/groups/landlords/membership').send({});
    expect(joined.status).toBe(201);
    expect((await app.put('/connect/groups/no-such-group/membership').send({})).status).toBe(404);

    await pool.query(
      "UPDATE connect.groups SET is_open = false WHERE group_key = 'contractor-network'",
    );
    try {
      expect((await app.put('/connect/groups/contractor-network/membership').send({})).status).toBe(
        409,
      );
      const after = await app.get('/connect/groups');
      expect(after.body.groups.map((g: { groupKey: string }) => g.groupKey)).not.toContain(
        'contractor-network',
      );
    } finally {
      await pool.query(
        "UPDATE connect.groups SET is_open = true WHERE group_key = 'contractor-network'",
      );
      caller = ACCOUNT;
    }
  });

  it('erases after a join in flight, so the join cannot bring the member back', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [ACCOUNT]);
      await client.query('INSERT INTO connect.members (account_id) VALUES ($1)', [ACCOUNT]);
      let done = false;
      const erase = app
        .delete(`/internal/account/${ACCOUNT}/data`)
        .set('X-Internal-Key', 'k'.repeat(40))
        .then((res) => {
          done = true;
          return res;
        });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(done).toBe(false);
      await client.query('COMMIT');
      expect((await erase).body).toEqual({ connect: 1 });
    } finally {
      client.release();
    }
    const left = await pool.query('SELECT 1 FROM connect.members WHERE account_id = $1', [ACCOUNT]);
    expect(left.rows).toHaveLength(0);
  });
});
