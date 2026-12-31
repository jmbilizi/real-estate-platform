/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { GET, POST } from './route';
import { PATCH } from './[id]/route';
import { POST as ADD_TASK } from './[id]/tasks/route';
import { DELETE as DELETE_TASK, PATCH as PATCH_TASK } from './[id]/tasks/[taskId]/route';

jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: jest.fn() }));
jest.mock('@/app/api/_lib/refresh', () => ({ tryRefreshToken: jest.fn() }));
const mockFetch = fetchGateway as jest.Mock;

const HOME = '0190a000-0000-7000-8000-0000000000a1';
const call = (
  method: string,
  body?: unknown,
  headers: Record<string, string> = { cookie: 'access_token=tok' },
) =>
  new NextRequest('http://localhost/api/home-plans', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const PLAN = '0190a000-0000-7000-8000-0000000000c1';
const ctx = { params: Promise.resolve({ id: PLAN }) };

beforeEach(() => mockFetch.mockReset());

describe('/api/home-plans', () => {
  it('lists as the signed-in user and never caches', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ items: [] })));
    const res = await GET(call('GET'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const [path, init] = mockFetch.mock.calls[0];
    expect(path).toBe('/property/home-plans');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('answers 401 to a signed-out caller and calls no gateway', async () => {
    expect((await GET(call('GET', undefined, {}))).status).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('forwards a valid create and passes the status through', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: 'p' }), { status: 201 }));
    const res = await POST(call('POST', { homeId: HOME, intent: 'buy' }));
    expect(res.status).toBe(201);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ homeId: HOME, intent: 'buy' });
  });

  it.each([
    { homeId: HOME },
    { homeId: HOME, intent: 'buy', accountId: 'other' },
    { homeId: 'x', intent: 'rent' },
  ])('rejects a bad create body %j before the gateway', async (body) => {
    expect((await POST(call('POST', body))).status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('answers 404 for a plan of another account, with no upstream detail', async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ detail: 'secret' }), { status: 404 }),
    );
    const res = await PATCH(call('PATCH', { stage: 'touring' }), ctx);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('secret');
    expect(mockFetch.mock.calls[0][0]).toBe(`/property/home-plans/${PLAN}`);
  });

  it('answers 404 to a malformed plan id and calls no gateway', async () => {
    const bad = { params: Promise.resolve({ id: '..' }) };
    expect((await PATCH(call('PATCH', { stage: 'touring' }), bad)).status).toBe(404);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('forwards a stage and date patch, and rejects an empty or bad one', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: 'p' })));
    expect(
      (await PATCH(call('PATCH', { stage: 'touring', moveDate: '2027-03-01' }), ctx)).status,
    ).toBe(200);
    expect((await PATCH(call('PATCH', {}), ctx)).status).toBe(400);
    expect((await PATCH(call('PATCH', { moveDate: '2027-02-30' }), ctx)).status).toBe(400);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('/api/home-plans/[id]/tasks', () => {
  const taskCtx = { params: Promise.resolve({ id: PLAN, taskId: 't-1' }) };

  it('forwards an add, and rejects an empty or long title before the gateway', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: PLAN }), { status: 201 }));
    expect((await ADD_TASK(call('POST', { title: 'Pack books' }), ctx)).status).toBe(201);
    expect(mockFetch.mock.calls[0][0]).toBe(`/property/home-plans/${PLAN}/tasks`);
    expect((await ADD_TASK(call('POST', { title: '  ' }), ctx)).status).toBe(400);
    expect((await ADD_TASK(call('POST', { title: 'x'.repeat(121) }), ctx)).status).toBe(400);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('passes the 409 of the added-task cap through', async () => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'conflict' } }), { status: 409 }),
    );
    expect((await ADD_TASK(call('POST', { title: 'More' }), ctx)).status).toBe(409);
  });

  it('forwards a mark patch and a delete', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: PLAN })));
    expect((await PATCH_TASK(call('PATCH', { done: true }), taskCtx)).status).toBe(200);
    expect(mockFetch.mock.calls[0][0]).toBe(`/property/home-plans/${PLAN}/tasks/t-1`);
    expect((await PATCH_TASK(call('PATCH', {}), taskCtx)).status).toBe(400);
    expect((await DELETE_TASK(call('DELETE'), taskCtx)).status).toBe(200);
    expect(mockFetch.mock.calls[1][1].method).toBe('DELETE');
  });

  it('answers 404 to a malformed plan or task id and calls no gateway', async () => {
    mockFetch.mockClear();
    const badPlan = { params: Promise.resolve({ id: '..' }) };
    const badTask = { params: Promise.resolve({ id: PLAN, taskId: '../x' }) };
    expect((await ADD_TASK(call('POST', { title: 'x' }), badPlan)).status).toBe(404);
    expect((await PATCH_TASK(call('PATCH', { done: true }), badTask)).status).toBe(404);
    expect((await DELETE_TASK(call('DELETE'), badTask)).status).toBe(404);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
