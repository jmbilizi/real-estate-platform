/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { GET } from './route';

jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: jest.fn() }));
const mockedFetch = fetchGateway as jest.Mock;
const req = () => new NextRequest('http://localhost/api/services/categories');

const CATEGORY = {
  id: '0190a000-0000-7000-8000-00000000000b',
  slug: 'cleaning',
  name: 'Cleaning',
  summary: 'Book a cleaning.',
  icon: 'sparkles',
  engagementModel: 'booking',
  licenceRule: 'none',
  settlementService: false,
  children: [],
};

describe('GET /api/services/categories', () => {
  beforeEach(() => mockedFetch.mockReset());

  it('returns the list and the cache header of the service', async () => {
    mockedFetch.mockResolvedValue(
      new Response(JSON.stringify({ categories: [CATEGORY] }), {
        headers: { 'cache-control': 'public, max-age=60' },
      }),
    );
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect((await res.json()).categories[0].slug).toBe('cleaning');
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it.each([502, 500, 503])('answers 503 when the gateway answers %i', async (status) => {
    mockedFetch.mockResolvedValue(new Response('{}', { status }));
    expect((await GET(req())).status).toBe(503);
  });

  it('answers 503 when the gateway is not reachable', async () => {
    mockedFetch.mockRejectedValue(new Error('down'));
    expect((await GET(req())).status).toBe(503);
  });

  it('passes a rate limit on as 429', async () => {
    mockedFetch.mockResolvedValue(new Response('{}', { status: 429 }));
    expect((await GET(req())).status).toBe(429);
  });

  it('answers 502 when the body is not the contract', async () => {
    mockedFetch.mockResolvedValue(new Response(JSON.stringify({ categories: [{ slug: 1 }] })));
    expect((await GET(req())).status).toBe(502);
  });
});
