/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { POST as decision } from './[id]/decision/route';
import { GET as one } from './[id]/route';
import { POST as licenseCheck } from './[id]/license-check/route';
import { GET as queue } from './submitted/route';

jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: jest.fn() }));
jest.mock('@/app/api/_lib/refresh', () => ({ tryRefreshToken: jest.fn() }));
const mockFetch = fetchGateway as jest.Mock;
const ID = '0190a000-0000-7000-8000-000000000001';
const ctx = { params: Promise.resolve({ id: ID }) };

const req = (
  method: string,
  body?: unknown,
  url = 'http://localhost/api/services/staff/profiles',
) =>
  new NextRequest(url, {
    method,
    headers: { cookie: 'access_token=tok' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => mockFetch.mockReset());

describe('/api/services/staff/profiles', () => {
  it('reads the queue, passes only the limit and never caches', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ items: [] })));
    const res = await queue(req('GET', undefined, 'http://localhost/x?limit=20&state=all'));
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(mockFetch.mock.calls[0][0]).toBe('/services/staff/profiles/submitted?limit=20');
  });

  it('reads one profile', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: ID })));
    await one(req('GET'), ctx);
    expect(mockFetch.mock.calls[0][0]).toBe(`/services/staff/profiles/${ID}`);
  });

  it('rebuilds the decision body and drops other keys', async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
    const res = await decision(
      req('POST', { decision: 'publish', reason: 'Checked.', accountId: 'evil' }),
      ctx,
    );
    expect(res.status).toBe(204);
    const [path, init] = mockFetch.mock.calls[0];
    expect(path).toBe(`/services/staff/profiles/${ID}/decision`);
    expect(JSON.parse(init.body)).toEqual({ decision: 'publish', reason: 'Checked.' });
  });

  it('rebuilds the license check body', async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
    await licenseCheck(req('POST', { checkedOn: '2026-12-01', register: 'MD DLLR', x: 1 }), ctx);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      checkedOn: '2026-12-01',
      register: 'MD DLLR',
    });
  });

  it('passes a 403 through and answers 400 to a body that is not an object', async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'forbidden', message: 'No.' } }), {
        status: 403,
      }),
    );
    expect((await decision(req('POST', { decision: 'publish', reason: 'x' }), ctx)).status).toBe(
      403,
    );
    expect((await decision(req('POST', 'text'), ctx)).status).toBe(400);
  });
});
