import request from 'supertest';
import { createApp } from '../app';
import type { IntrospectionOutcome } from '../shared/account-introspection';
import type { Queryable } from '../shared/db';

const noConnect = (): never => {
  throw new Error('This test opens no transaction.');
};

const ID = '0190a000-0000-7000-8000-00000000000b';
const VERSION = '2026-12-30T10:00:00.000Z';
const staffAccount: IntrospectionOutcome = {
  kind: 'account',
  accountId: '0190a000-0000-7000-8000-00000000000a',
  roles: ['Admin'],
};
const valid = {
  slug: 'pool-care',
  name: "Pool Care & Spa's",
  summary: 'Pool upkeep.',
  engagementModel: 'booking',
};

function appFor(
  outcome: IntrospectionOutcome,
  query: Queryable['query'] = async () => ({ rows: [] }),
): ReturnType<typeof request> {
  return request(
    createApp({
      pool: { query, connect: noConnect },
      introspection: { introspect: async () => outcome },
    }),
  );
}
const failing =
  (code: string): Queryable['query'] =>
  async () => {
    throw Object.assign(new Error('database'), { code });
  };

describe('staff category routes', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['get', '/services/staff/categories'],
    ['post', '/services/staff/categories'],
    ['patch', `/services/staff/categories/${ID}`],
  ] as const)('%s %s answers 401 with no session', async (method, path) => {
    expect((await appFor({ kind: 'signed-out' })[method](path)).status).toBe(401);
  });

  it('answers 403 to a caller that is not an admin', async () => {
    const app = appFor({
      kind: 'account',
      accountId: staffAccount.kind === 'account' ? staffAccount.accountId : '',
      roles: ['User', 'Agent'],
    });
    expect((await app.get('/services/staff/categories')).status).toBe(403);
  });

  it('answers 503 when account-service does not answer', async () => {
    expect((await appFor({ kind: 'unavailable' }).get('/services/staff/categories')).status).toBe(
      503,
    );
  });

  it.each([
    ['a bad slug', { ...valid, slug: 'Pool Care' }],
    ['an unknown field', { ...valid, owner: 'x' }],
    ['an unknown engagement model', { ...valid, engagementModel: 'auction' }],
    ['an empty name', { ...valid, name: ' ' }],
  ])('POST answers 400 to %s', async (_label, body) => {
    expect((await appFor(staffAccount).post('/services/staff/categories').send(body)).status).toBe(
      400,
    );
  });

  it('POST answers 409 to a slug that is in use', async () => {
    const response = await appFor(staffAccount, failing('23505'))
      .post('/services/staff/categories')
      .send(valid);
    expect(response.status).toBe(409);
  });

  it('answers 400 when the database refuses a parent', async () => {
    const app = appFor(staffAccount, failing('23514'));
    expect(
      (await app.post('/services/staff/categories').send({ ...valid, parentId: ID })).status,
    ).toBe(400);
  });

  it.each([
    ['a slug', { updatedAt: VERSION, slug: 'other' }],
    ['no version', { name: 'New' }],
    ['a bad version', { updatedAt: 'yesterday' }],
    ['no change', { updatedAt: VERSION }],
  ])('PATCH answers 400 to %s', async (_label, body) => {
    expect(
      (await appFor(staffAccount).patch(`/services/staff/categories/${ID}`).send(body)).status,
    ).toBe(400);
  });

  it('PATCH answers 400 to an id that is not a UUID', async () => {
    const response = await appFor(staffAccount)
      .patch('/services/staff/categories/1')
      .send({ updatedAt: VERSION });
    expect(response.status).toBe(400);
  });

  it('PATCH answers 404 for no row and 409 for an old version', async () => {
    const send = (exists: boolean) =>
      appFor(staffAccount, async (sql: string) => ({
        rows: sql.includes('WITH old') || !exists ? [] : [{}],
      }))
        .patch(`/services/staff/categories/${ID}`)
        .send({ updatedAt: VERSION, name: 'New' });
    expect((await send(false)).status).toBe(404);
    expect((await send(true)).status).toBe(409);
  });
});
