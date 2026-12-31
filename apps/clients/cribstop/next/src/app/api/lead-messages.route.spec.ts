/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGatewayAsUser } from '@/app/api/_lib/authed-gateway';
import { GET as BUYER_GET, POST as BUYER_POST } from './requests/[id]/messages/route';
import { POST as END } from './requests/[id]/messages/end/route';
import { GET as AGENT_GET, POST as AGENT_POST } from './agent/leads/[id]/messages/route';

jest.mock('@/app/api/_lib/authed-gateway', () => ({ fetchGatewayAsUser: jest.fn() }));
const gateway = fetchGatewayAsUser as jest.Mock;
const ctx = { params: Promise.resolve({ id: 'abc' }) };
const post = (body: unknown) =>
  new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) });
const reply = (body: unknown, status = 200) =>
  gateway.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => gateway.mockReset());

describe('lead message routes (#1165)', () => {
  it('read the thread through the gateway with no-store', async () => {
    reply({ state: 'open', messages: [] });
    const res = await BUYER_GET(new NextRequest('http://localhost/x'), ctx);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(gateway.mock.calls[0][1]).toBe('/property/requests/abc/messages');
    await AGENT_GET(new NextRequest('http://localhost/x'), ctx);
    expect(gateway.mock.calls[1][1]).toBe('/property/agent/leads/abc/messages');
  });

  it('send only the body field', async () => {
    reply({ id: 'm' }, 201);
    const res = await BUYER_POST(post({ body: 'Hello', senderRole: 'agent' }), ctx);
    expect(res.status).toBe(400);
    expect(gateway).not.toHaveBeenCalled();
    await AGENT_POST(post({ body: 'Hello' }), ctx);
    expect(gateway.mock.calls[0][2]).toEqual({ method: 'POST', body: { body: 'Hello' } });
  });

  it('refuse a blank or a long text before the gateway', async () => {
    for (const body of ['  ', 'x'.repeat(2001)]) {
      expect((await BUYER_POST(post({ body }), ctx)).status).toBe(400);
    }
    expect(gateway).not.toHaveBeenCalled();
  });

  it('end the talk with 204 and no body', async () => {
    gateway.mockResolvedValue(new Response(null, { status: 204 }));
    const res = await END(post({}), ctx);
    expect(res.status).toBe(204);
    expect(gateway.mock.calls[0][1]).toBe('/property/requests/abc/messages/end');
  });

  it('pass a 404 and a 409 through', async () => {
    reply({ error: { code: 'not_found', message: 'x' } }, 404);
    expect((await BUYER_GET(new NextRequest('http://localhost/x'), ctx)).status).toBe(404);
    reply({ error: { code: 'conflict', message: 'x' } }, 409);
    expect((await AGENT_POST(post({ body: 'Hi' }), ctx)).status).toBe(409);
  });
});
