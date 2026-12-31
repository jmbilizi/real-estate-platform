import request from 'supertest';
import { createApp } from '../app';
import type { TopicsStore } from './store';

type Lookup = Parameters<typeof createApp>[0]['places'];

function setup(places?: Lookup): {
  store: jest.Mocked<TopicsStore>;
  app: ReturnType<typeof request>;
} {
  const store: jest.Mocked<TopicsStore> = {
    list: jest.fn().mockResolvedValue([{ slug: 'moving-in', name: 'Moving in' }]),
    usable: jest.fn(),
  };
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    topicsStore: store,
    places: places ?? { lookup: async () => ({ kind: 'unknown' }) },
    introspection: { introspect: async () => ({ kind: 'signed-out' }) },
  });
  return { store, app: request(app) };
}

describe('GET /connect/topics', () => {
  it('lists the topics for a signed-out caller', async () => {
    const { app, store } = setup();
    const response = await app.get('/connect/topics');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ topics: [{ slug: 'moving-in', name: 'Moving in' }] });
    expect(store.list).toHaveBeenCalledWith(undefined);
  });

  it('filters by group kind and refuses an unknown kind', async () => {
    const { app, store } = setup();
    expect((await app.get('/connect/topics?kind=city')).status).toBe(200);
    expect(store.list).toHaveBeenCalledWith('city');
    expect((await app.get('/connect/topics?kind=planet')).status).toBe(400);
    expect((await app.get('/connect/topics?x=1')).status).toBe(400);
  });
});

describe('GET /connect/groups/:groupKey', () => {
  const row = {
    group_key: 'landlords',
    kind: 'professional',
    name: 'Landlords',
    summary: 'S.',
    is_open: true,
  };
  const withRow = (rows: unknown[], places?: Lookup) => {
    const store: jest.Mocked<TopicsStore> = {
      list: jest.fn().mockResolvedValue([{ slug: 'moving-in', name: 'Moving in' }]),
      usable: jest.fn(),
    };
    const lookup = jest.fn(places?.lookup ?? (async () => ({ kind: 'unknown' as const })));
    const app = createApp({
      pool: { query: async () => ({ rows }) },
      topicsStore: store,
      places: { lookup },
      introspection: { introspect: async () => ({ kind: 'signed-out' }) },
    });
    return { app: request(app), store, lookup };
  };

  it('returns a group row with its open topics, signed out, and no property call', async () => {
    const { app, store, lookup } = withRow([row]);
    const response = await app.get('/connect/groups/landlords');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      groupKey: 'landlords',
      kind: 'professional',
      name: 'Landlords',
      summary: 'S.',
      open: true,
      topics: [{ slug: 'moving-in', name: 'Moving in' }],
    });
    expect(store.list).toHaveBeenCalledWith('professional');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('returns no topics for a closed group', async () => {
    const { app, store } = withRow([{ ...row, is_open: false }]);
    const response = await app.get('/connect/groups/landlords');
    expect(response.body).toMatchObject({ open: false, topics: [] });
    expect(store.list).not.toHaveBeenCalled();
  });

  it('answers a city nobody joined from the listing data', async () => {
    const { app } = withRow([], {
      lookup: async () => ({ kind: 'found', placeKind: 'city', label: 'Place, MD' }),
    });
    const response = await app.get(`/connect/groups/${encodeURIComponent('md|place')}`);
    expect(response.body).toMatchObject({ kind: 'city', name: 'Place, MD', open: true });
  });

  it('answers 404 for an unknown slug or place and 503 when the lookup fails', async () => {
    expect((await withRow([]).app.get('/connect/groups/no-such-group')).status).toBe(404);
    expect(
      (await withRow([]).app.get(`/connect/groups/${encodeURIComponent('md|nope')}`)).status,
    ).toBe(404);
    const down = withRow([], { lookup: async () => ({ kind: 'unavailable' }) });
    expect((await down.app.get(`/connect/groups/${encodeURIComponent('md|x')}`)).status).toBe(503);
  });
});
