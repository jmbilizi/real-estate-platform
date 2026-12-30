import request from 'supertest';
import { createApp } from '../app';

const noConnect = (): never => {
  throw new Error('This test opens no transaction.');
};

const ROW = {
  id: '0190a000-0000-7000-8000-00000000000b',
  slug: 'cleaning',
  name: "Cleaning & Maid's",
  summary: 'Book a cleaning.',
  icon: 'sparkles',
  parent_id: null,
  engagement_model: 'booking',
  licence_rule: 'none',
  settlement_service: false,
};
const CHILD = {
  ...ROW,
  id: '0190a000-0000-7000-8000-00000000000c',
  slug: 'kid',
  parent_id: ROW.id,
};

describe('GET /services/categories', () => {
  const appWith = (rows: unknown[]): ReturnType<typeof request> =>
    request(createApp({ pool: { query: async () => ({ rows }), connect: noConnect } }));

  it('nests the children, sends a cache header and an ETag, and answers 304', async () => {
    const app = appWith([ROW, CHILD]);
    const first = await app.get('/services/categories');
    expect(first.status).toBe(200);
    expect(first.body.categories).toHaveLength(1);
    expect(first.body.categories[0]).toMatchObject({ slug: 'cleaning', name: ROW.name });
    expect(first.body.categories[0].children.map((child: { slug: string }) => child.slug)).toEqual([
      'kid',
    ]);
    expect(first.body.categories[0]).toMatchObject({ settlementService: false });
    expect(first.body.categories[0]).not.toHaveProperty('parent_id');
    expect(first.headers['cache-control']).toBe('public, max-age=60');
    const etag = String(first.headers['etag']);
    expect((await app.get('/services/categories').set('If-None-Match', etag)).status).toBe(304);
  });

  it('hides a child whose parent is not in the list', async () => {
    const response = await appWith([CHILD]).get('/services/categories');
    expect(response.body).toEqual({ categories: [] });
  });
});
