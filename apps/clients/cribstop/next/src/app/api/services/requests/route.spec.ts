/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { POST } from './route';

jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: jest.fn() }));
jest.mock('@/app/api/_lib/refresh', () => ({ tryRefreshToken: jest.fn() }));
const mockFetch = fetchGateway as jest.Mock;

const req = (body: unknown) =>
  new NextRequest('http://localhost/api/services/requests', {
    method: 'POST',
    headers: { cookie: 'access_token=tok' },
    body: JSON.stringify(body),
  });

beforeEach(() => mockFetch.mockReset());

describe('POST /api/services/requests', () => {
  it('sends as the signed-in user, keeps only contract keys and never caches', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: 'x' }), { status: 201 }));
    const res = await POST(
      req({
        professionalId: '0190a000-0000-7000-8000-0000000000c1',
        category: 'movers',
        contactName: 'Sam',
        facts: [],
        answers: [],
        consentVersion: 'v',
        consumerAccountId: 'evil',
        email: 'evil@example.test',
      }),
    );
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const [path, init] = mockFetch.mock.calls[0];
    expect(path).toBe('/services/requests');
    expect(init.headers.Authorization).toBe('Bearer tok');
    const sent = JSON.parse(init.body);
    expect(sent).not.toHaveProperty('consumerAccountId');
    expect(sent).not.toHaveProperty('email');
    expect(sent.contactName).toBe('Sam');
  });

  it('answers 400 for a body that is not an object', async () => {
    const res = await POST(req('text'));
    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
