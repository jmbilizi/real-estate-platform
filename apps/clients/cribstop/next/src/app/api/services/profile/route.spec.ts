/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { GET, PUT } from './route';
import { POST } from './submit/route';

jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: jest.fn() }));
jest.mock('@/app/api/_lib/refresh', () => ({ tryRefreshToken: jest.fn() }));
const mockFetch = fetchGateway as jest.Mock;

const req = (
  method: string,
  body?: unknown,
  headers: Record<string, string> = { cookie: 'access_token=tok' },
) =>
  new NextRequest('http://localhost/api/services/profile', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => mockFetch.mockReset());

describe('/api/services/profile', () => {
  it('reads the profile as the signed-in user and never caches', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: 'x' })));
    const res = await GET(req('GET'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const [path, init] = mockFetch.mock.calls[0];
    expect(path).toBe('/services/profiles/me');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('rebuilds the body from the contract keys and drops the rest', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: 'x' }), { status: 201 }));
    const res = await PUT(
      req('PUT', {
        businessName: 'A',
        about: 'B',
        categories: ['movers'],
        servicePlaces: ['md|a'],
        accountId: 'evil',
      }),
    );
    expect(res.status).toBe(201);
    const [path, init] = mockFetch.mock.calls[0];
    expect(path).toBe('/services/profiles/me');
    expect(JSON.parse(init.body)).toEqual({
      businessName: 'A',
      about: 'B',
      categories: ['movers'],
      servicePlaces: ['md|a'],
    });
  });

  it('answers 400 to a body that is not an object', async () => {
    expect((await PUT(req('PUT', 'text'))).status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('sends a profile to staff', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ state: 'submitted' })));
    expect((await POST(req('POST'))).status).toBe(200);
    expect(mockFetch.mock.calls[0][0]).toBe('/services/profiles/me/submit');
  });

  it('answers 401 to a signed-out caller and calls no gateway', async () => {
    expect((await GET(req('GET', undefined, {}))).status).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('passes a conflict through', async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'conflict', message: 'm' } }), { status: 409 }),
    );
    expect((await PUT(req('PUT', { businessName: 'A' }))).status).toBe(409);
  });
});
