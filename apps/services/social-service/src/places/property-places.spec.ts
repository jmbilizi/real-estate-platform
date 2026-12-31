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

  it('pages until it finds a neighborhood past the first hundred', async () => {
    const filler = Array.from({ length: 100 }, (_, i) => ({
      key: `md|bethesda|n${i}`,
      name: `N${i}`,
      city: 'Bethesda',
    }));
    const fetched = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: filler, total: 130 })))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [{ key: 'md|bethesda|late', name: 'Late', city: 'Bethesda' }],
            total: 130,
          }),
        ),
      );
    expect(await directory.lookup('md|bethesda|late')).toMatchObject({ kind: 'found' });
    expect(new URL(String(fetched.mock.calls[1]?.[0])).searchParams.get('offset')).toBe('100');
  });

  const suggestions = (names: string[]): { suggestions: unknown[] } => ({
    suggestions: names.map((name) => ({ kind: 'city', name, city: name, state: 'MD' })),
  });

  it('finds a city that holds no neighborhood', async () => {
    const fetched = answer(200, suggestions(['Bethesda']));
    expect(await directory.lookup('md|bethesda')).toEqual({
      kind: 'found',
      placeKind: 'city',
      label: 'Bethesda, MD',
    });
    expect(new URL(String(fetched.mock.calls[0]?.[0])).pathname).toBe('/listings/suggest');
  });

  it('reads again with the first word when the full name misses', async () => {
    const fetched = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(suggestions([]))))
      .mockResolvedValueOnce(new Response(JSON.stringify(suggestions(['Mt. Airy']))));
    expect(await directory.lookup('md|mt-airy')).toMatchObject({ kind: 'found' });
    expect(new URL(String(fetched.mock.calls[1]?.[0])).searchParams.get('q')).toBe('mt');
  });

  it('answers unknown for a city of another state or name', async () => {
    answer(200, suggestions(['Bethesda Heights']));
    expect(await directory.lookup('md|bethesda')).toEqual({ kind: 'unknown' });
    answer(200, {
      suggestions: [{ kind: 'city', name: 'Bethesda', city: 'Bethesda', state: 'VA' }],
    });
    expect(await directory.lookup('md|bethesda')).toEqual({ kind: 'unknown' });
  });

  it('answers unknown for a city key that is not the listing slug', async () => {
    for (const key of ['md|baltimore-', 'md|baltimore!', 'md|Baltimore', 'md|-baltimore']) {
      answer(200, suggestions(['Baltimore']));
      expect(await directory.lookup(key)).toEqual({ kind: 'unknown' });
    }
    answer(200, suggestions(['Baltimore']));
    expect(await directory.lookup('md|baltimore')).toMatchObject({ kind: 'found' });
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
