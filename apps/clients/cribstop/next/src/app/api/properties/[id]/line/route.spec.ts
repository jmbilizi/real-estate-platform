/** @jest-environment node */
import { NextRequest } from 'next/server';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { aPropertyPage } from '@/test/fixtures';
import { GET } from './route';

jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: jest.fn() }));
const mockFetch = fetchGateway as jest.Mock;

const HOME = '44444444-4444-4444-8444-444444444444';
const get = (id = HOME) =>
  GET(new NextRequest('http://localhost/api/properties/x/line'), {
    params: Promise.resolve({ id }),
  });
const answer = (body: unknown, status = 200) =>
  mockFetch.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => mockFetch.mockReset());

describe('GET /api/properties/[id]/line', () => {
  it('says shown, with the masked address line, for a displayable home', async () => {
    answer(aPropertyPage());
    expect(await (await get()).json()).toEqual({
      state: 'shown',
      title: '118 Baggett Place, Alexandria, VA 22301',
    });
    expect(mockFetch.mock.calls[0][0]).toBe(`/property/properties/${HOME}/page`);
  });

  it('says gone for an off-market home, and for a 404', async () => {
    answer(aPropertyPage({ marketStatus: 'Off market' }));
    expect((await (await get()).json()).state).toBe('gone');
    answer({ error: { code: 'not_found' } }, 404);
    expect(await (await get()).json()).toEqual({ state: 'gone' });
  });

  it('says gone for a malformed id and calls no gateway', async () => {
    expect(await (await get('..')).json()).toEqual({ state: 'gone' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('answers 503, never gone, when the read fails or the body is wrong', async () => {
    answer({}, 500);
    expect((await get()).status).toBe(503);
    mockFetch.mockRejectedValue(new Error('down'));
    expect((await get()).status).toBe(503);
    answer({ nope: 1 });
    expect((await get()).status).toBe(503);
  });
});
