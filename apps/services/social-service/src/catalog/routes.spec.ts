import request from 'supertest';
import type { StaffGroup } from '@social/contracts';
import { createApp } from '../app';
import type { CatalogStore } from './store';

const GROUP: StaffGroup = {
  groupKey: 'landlords',
  kind: 'professional',
  name: 'Landlords',
  summary: '',
  sortOrder: 40,
  open: true,
  revision: 1,
  memberCount: 0,
  postCount: 0,
};
const STAFF = '0190a000-0000-7000-8000-000000000071';

function setup(roles: string[] = ['Moderator']) {
  const store: jest.Mocked<CatalogStore> = {
    listGroups: jest.fn().mockResolvedValue([GROUP]),
    listTopics: jest.fn().mockResolvedValue([]),
    createGroup: jest.fn().mockResolvedValue({ kind: 'ok', value: GROUP }),
    updateGroup: jest.fn().mockResolvedValue({ kind: 'ok', value: GROUP }),
    createTopic: jest.fn().mockResolvedValue({ kind: 'duplicate' }),
    updateTopic: jest.fn().mockResolvedValue({ kind: 'stale' }),
  };
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    catalogStore: store,
    introspection: {
      introspect: async () => ({ kind: 'account', accountId: STAFF, roles, emailConfirmed: true }),
    },
  });
  return { store, app: request(app) };
}

describe('staff catalog routes', () => {
  it.each(['User', 'Agent'])('answers 403 for the role %s', async (role) => {
    const { app, store } = setup([role]);
    expect((await app.get('/connect/staff/groups')).status).toBe(403);
    expect((await app.post('/connect/staff/groups').send({})).status).toBe(403);
    expect(store.listGroups).not.toHaveBeenCalled();
  });

  it('lets Admin, SuperAdmin and Moderator read', async () => {
    for (const role of ['Admin', 'SuperAdmin', 'Moderator']) {
      expect((await setup([role]).app.get('/connect/staff/groups')).status).toBe(200);
    }
  });

  it('refuses a place kind, an unknown field and a key with a bar', async () => {
    const { app } = setup();
    const send = (body: object) => app.post('/connect/staff/groups').send(body);
    expect((await send({ groupKey: 'x', kind: 'city', name: 'X' })).status).toBe(400);
    expect((await send({ groupKey: 'x', kind: 'topic', name: 'X', extra: 1 })).status).toBe(400);
    expect((await send({ groupKey: 'md|x', kind: 'topic', name: 'X' })).status).toBe(400);
  });

  it('needs the revision and one change on an update', async () => {
    const { app, store } = setup();
    expect((await app.patch('/connect/staff/groups/landlords').send({ name: 'X' })).status).toBe(
      400,
    );
    expect((await app.patch('/connect/staff/groups/landlords').send({ revision: 1 })).status).toBe(
      400,
    );
    expect(store.updateGroup).not.toHaveBeenCalled();
  });

  it('maps a duplicate and a stale revision to 409, and a place edit to 400', async () => {
    const { app, store } = setup();
    const topic = await app
      .post('/connect/staff/topics')
      .send({ slug: 'moving-in', name: 'Moving in', kinds: ['city'] });
    expect(topic.status).toBe(409);
    const stale = await app
      .patch('/connect/staff/topics/moving-in')
      .send({ revision: 1, open: false });
    expect(stale.status).toBe(409);
    store.updateGroup.mockResolvedValue({ kind: 'place-locked' });
    const place = await app
      .patch('/connect/staff/groups/md%7Ccity')
      .send({ revision: 1, name: 'X' });
    expect(place.status).toBe(400);
  });
});
