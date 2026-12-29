/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { GET } from './route';

jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: jest.fn() }));
jest.mock('@/app/api/_lib/refresh', () => ({ tryRefreshToken: jest.fn() }));
const mockFetch = fetchGateway as jest.Mock;

const req = (query = '', headers: Record<string, string> = { cookie: 'access_token=tok' }) =>
  new NextRequest(`http://localhost/api/requests${query}`, { headers });

beforeEach(() => mockFetch.mockReset());

describe('GET /api/requests', () => {
  it('forwards only the paging, as the signed-in user, and never caches', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ results: [] })));
    const res = await GET(req('?page=2&pageSize=10&accountId=other&email=a@b.co'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const [path, init] = mockFetch.mock.calls[0];
    expect(path).toBe('/property/requests?page=2&pageSize=10');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('answers 401 to a signed-out caller and calls no gateway', async () => {
    const res = await GET(req('', {}));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([429, 500, 503])('passes a %i through with no upstream detail', async (status) => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ detail: 'secret' }), { status }));
    const res = await GET(req());
    expect(res.status).toBe(status);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.text()).not.toContain('secret');
  });

  it('answers 502 when the body is not JSON', async () => {
    mockFetch.mockResolvedValue(new Response('<html>'));
    expect((await GET(req())).status).toBe(502);
  });
});
