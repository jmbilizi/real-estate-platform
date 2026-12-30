import request from 'supertest';
import { createApp } from '../app';
import type { TopicsStore } from './store';

function setup(): { store: jest.Mocked<TopicsStore>; app: ReturnType<typeof request> } {
  const store: jest.Mocked<TopicsStore> = {
    list: jest.fn().mockResolvedValue([{ slug: 'moving-in', name: 'Moving in' }]),
    usable: jest.fn(),
  };
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    topicsStore: store,
    places: { lookup: async () => ({ kind: 'unknown' }) },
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
