import { createPropertyPlaceDirectory } from './property-places';

const directory = createPropertyPlaceDirectory({ baseUrl: 'http://property:3002', timeoutMs: 100 });
const answer = (status: number, body: unknown): jest.SpyInstance =>
  jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('property place directory', () => {
  afterEach(() => jest.restoreAllMocks());

  it('finds a neighborhood by its key', async () => {
    const fetched = answer(200, {
      results: [
        { key: 'md|bethesda|woodmont', name: 'Woodmont', city: 'Bethesda', state: 'MD' },
        { key: 'md|bethesda|other', name: 'Other', city: 'Bethesda', state: 'MD' },
      ],
    });
    expect(await directory.lookup('md|bethesda|woodmont')).toEqual({
      kind: 'found',
      placeKind: 'neighborhood',
      label: 'Woodmont, Bethesda',
    });
    const url = new URL(String(fetched.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/listings/neighborhoods');
    expect(url.searchParams.get('place')).toBe('bethesda, MD');
  });

  it('finds a city when its listings hold a neighborhood', async () => {
    answer(200, { results: [{ key: 'md|bethesda|x', name: 'X', city: 'Bethesda', state: 'MD' }] });
    expect(await directory.lookup('md|bethesda')).toEqual({
      kind: 'found',
      placeKind: 'city',
      label: 'Bethesda, MD',
    });
  });

  it('answers unknown for a key that no row matches or that cannot parse', async () => {
    answer(200, { results: [{ key: 'md|bethesda|x', name: 'X', city: 'Bethesda', state: 'MD' }] });
    expect(await directory.lookup('md|bethesda|nowhere')).toEqual({ kind: 'unknown' });
    expect(await directory.lookup('bad')).toEqual({ kind: 'unknown' });
  });

  it.each([500, 503])('answers unavailable for status %i', async (status) => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    answer(status, {});
    expect(await directory.lookup('md|bethesda')).toEqual({ kind: 'unavailable' });
  });

  it('answers unavailable when the call fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await directory.lookup('md|bethesda')).toEqual({ kind: 'unavailable' });
  });
});
