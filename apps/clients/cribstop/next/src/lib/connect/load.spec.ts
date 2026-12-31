import { cityPlace, neighborhoodPlace } from './place';

jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/app/api/_lib/listings-gateway', () => ({
  clientIpOf: () => null,
  proxyListingsRead: jest.fn(),
}));

import {
  loadCityNeighborhoods,
  loadConnectIndex,
  loadFreshness,
  loadPlaceRows,
  type Read,
  resolvePlace,
} from './load';

const suggest = {
  suggestions: [{ kind: 'city', name: 'Alexandria', city: 'Alexandria', state: 'VA' }],
};
const envelope = (results: unknown[], total = results.length) => ({ results, total });
const row = (name: string, total: number, city = 'Alexandria', state = 'VA') => ({
  key: `${state}|${city}|${name}`.toLowerCase(),
  name,
  city,
  state,
  slug: name.toLowerCase().replace(/ /g, '-'),
  total,
  sale: total,
  rent: 0,
  centroid: null,
  bounds: null,
});

describe('resolvePlace', () => {
  it('finds a city and its active count', async () => {
    const read: Read = async (path) => (path === '/suggest' ? suggest : envelope([], 42));
    const result = await resolvePlace({ kind: 'city', cityWords: 'alexandria', state: 'VA' }, read);
    expect(result).toMatchObject({ status: 'found', activeCount: 42 });
    expect(result.status === 'found' && result.place.key).toBe('va|alexandria');
  });

  it('finds a neighborhood by slug within its city', async () => {
    const read: Read = async (path) =>
      path === '/suggest' ? suggest : { results: [row('Del Ray', 7)], total: 1 };
    const result = await resolvePlace(
      { kind: 'neighborhood', cityWords: 'alexandria', state: 'VA', slug: 'del-ray' },
      read,
    );
    expect(result).toMatchObject({ status: 'found', activeCount: 7 });
    expect(result.status === 'found' && result.place.key).toBe('va|alexandria|del ray');
  });

  it('gives not-found for a city the data does not hold', async () => {
    const read: Read = async () => ({ suggestions: [] });
    expect(await resolvePlace({ kind: 'city', cityWords: 'nowhere', state: 'VA' }, read)).toEqual({
      status: 'not-found',
    });
  });

  it('gives not-found for an unknown neighborhood', async () => {
    const read: Read = async (path) => (path === '/suggest' ? suggest : { results: [], total: 0 });
    expect(
      await resolvePlace(
        { kind: 'neighborhood', cityWords: 'alexandria', state: 'VA', slug: 'zzz' },
        read,
      ),
    ).toEqual({ status: 'not-found' });
  });

  it('gives error, never not-found, when the read fails', async () => {
    const read: Read = async () => null;
    expect(
      await resolvePlace({ kind: 'city', cityWords: 'alexandria', state: 'VA' }, read),
    ).toEqual({ status: 'error' });
  });

  it('keeps the page when only the count read fails', async () => {
    const read: Read = async (path) => (path === '/suggest' ? suggest : null);
    const result = await resolvePlace({ kind: 'city', cityWords: 'alexandria', state: 'VA' }, read);
    expect(result).toMatchObject({ status: 'found', activeCount: null });
  });
});

describe('resolvePlace with a punctuated city', () => {
  it('finds Mt. Airy by the first word when the full-name read misses', async () => {
    const read: Read = async (path, q) => {
      if (path === '/suggest') {
        return q.get('q') === 'mt'
          ? { suggestions: [{ kind: 'city', name: 'Mt. Airy', city: 'Mt. Airy', state: 'MD' }] }
          : { suggestions: [] };
      }
      return envelope([], 4);
    };
    const result = await resolvePlace({ kind: 'city', cityWords: 'mt airy', state: 'MD' }, read);
    expect(result).toMatchObject({ status: 'found', activeCount: 4 });
    expect(result.status === 'found' && result.place.path).toBe('/connect/mt-airy-md');
  });
});

describe('loadPlaceRows', () => {
  const place = neighborhoodPlace('Del Ray', 'Alexandria', 'VA');

  it('reads six rows with the filter and type of each, skipping totals', async () => {
    const queries: URLSearchParams[] = [];
    const read: Read = async (_p, q) => {
      queries.push(q);
      return envelope([{ id: 'x' }]);
    };
    const rows = await loadPlaceRows(place, read);
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.status === 'ok')).toBe(true);
    expect(queries.every((q) => q.get('neighborhood') === 'Del Ray')).toBe(true);
    expect(queries.every((q) => q.get('skipTotal') === 'true')).toBe(true);
    expect(queries.filter((q) => q.get('listedWithinDays') === '7')).toHaveLength(2);
    expect(queries.filter((q) => q.get('priceReduced') === 'true')).toHaveLength(2);
    expect(queries.filter((q) => q.get('openHouse') === 'true')).toHaveLength(2);
    expect(queries.filter((q) => q.get('listingType') === 'rent')).toHaveLength(3);
  });

  it('marks one failed read and keeps the others', async () => {
    let n = 0;
    const read: Read = async () => (n++ === 0 ? null : envelope([]));
    const rows = await loadPlaceRows(cityPlace('Alexandria', 'VA'), read);
    expect(rows.filter((r) => r.status === 'failed')).toHaveLength(1);
    expect(rows.filter((r) => r.status === 'ok')).toHaveLength(5);
  });
});

describe('loadFreshness', () => {
  it('needs a date and a source', async () => {
    expect(
      await loadFreshness(async () => ({
        dataUpdatedAt: '2026-12-28T10:00:00.000Z',
        lastSyncedAt: '2026-12-29T10:00:00.000Z',
        sources: ['brightMLS'],
        listingCount: 3,
      })),
    ).toEqual({ asOf: '2026-12-29T10:00:00.000Z', sources: ['brightMLS'] });
    expect(
      await loadFreshness(async () => ({
        dataUpdatedAt: null,
        sources: [],
        listingCount: 0,
      })),
    ).toBeNull();
    expect(await loadFreshness(async () => null)).toBeNull();
  });
});

describe('loadConnectIndex', () => {
  it('orders neighborhoods by count then name and reads each city count', async () => {
    const read: Read = async (path, q) => {
      if (path === '/neighborhoods') {
        const all = [row('B', 5), row('A', 5), row('C', 9, 'Bethesda', 'MD')];
        const rows = all.filter((r) => r.state === q.get('state'));
        return { results: rows, total: rows.length };
      }
      return envelope([], q.get('city') === 'Bethesda' ? 30 : 80);
    };
    const index = await loadConnectIndex(read);
    expect(
      index.neighborhoods.status === 'ok' && index.neighborhoods.links.map((l) => l.name),
    ).toEqual(['C', 'A', 'B']);
    expect(
      index.cities.status === 'ok' && index.cities.links.map((l) => [l.name, l.count]),
    ).toEqual([
      ['Alexandria, VA', 80],
      ['Bethesda, MD', 30],
    ]);
  });

  it('asks for the licensed states only, and fails when one of them fails', async () => {
    const states: (string | null)[] = [];
    const index = await loadConnectIndex(async (path, q) => {
      if (path !== '/neighborhoods') return envelope([], 1);
      states.push(q.get('state'));
      return q.get('state') === 'VA' ? null : { results: [], total: 0 };
    });
    expect(states).toEqual(['MD', 'DC', 'VA']);
    expect(index.neighborhoods).toEqual({ status: 'failed' });
  });

  it('reports a failed read, not an empty list', async () => {
    const index = await loadConnectIndex(async () => null);
    expect(index.neighborhoods).toEqual({ status: 'failed' });
    expect(index.cities).toEqual({ status: 'failed' });
  });
});

describe('loadCityNeighborhoods', () => {
  const place = cityPlace('Baltimore', 'MD');
  const all = Array.from({ length: 250 }, (_, i) => row(`Hood ${i}`, 250 - i, 'Baltimore', 'MD'));
  const read: Read = async (_path, query) => {
    const offset = Number(query.get('offset'));
    return envelope(all.slice(offset, offset + Number(query.get('limit'))), all.length);
  };

  it('reads every page of a city with more than one page', async () => {
    const links = await loadCityNeighborhoods(place, read);
    if (links.status !== 'ok') throw new Error('The list failed.');
    expect(links.links).toHaveLength(250);
    expect(links.links.at(-1)?.name).toBe('Hood 249');
  });

  it('fails the list when a later page fails, so a cut list never looks complete', async () => {
    const broken: Read = (path, query) =>
      query.get('offset') === '100' ? Promise.resolve(null) : read(path, query);
    expect(await loadCityNeighborhoods(place, broken)).toEqual({ status: 'failed' });
  });
});
