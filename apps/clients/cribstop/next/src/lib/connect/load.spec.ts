jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/app/api/_lib/listings-gateway', () => ({
  clientIpOf: () => null,
  proxyListingsRead: jest.fn(),
}));

import { loadFreshness, type Read, resolvePlace } from './load';

const suggest = {
  suggestions: [{ kind: 'city', name: 'Alexandria', city: 'Alexandria', state: 'VA' }],
};
const envelope = (results: unknown[], total = results.length) => ({ results, total });
describe('resolvePlace', () => {
  it('finds a city and its active count', async () => {
    const read: Read = async (path) => (path === '/suggest' ? suggest : envelope([], 42));
    const result = await resolvePlace({ kind: 'city', cityWords: 'alexandria', state: 'VA' }, read);
    expect(result).toMatchObject({ status: 'found', activeCount: 42 });
    expect(result.status === 'found' && result.place.key).toBe('va|alexandria');
  });

  it('gives not-found for a city the data does not hold', async () => {
    const read: Read = async () => ({ suggestions: [] });
    expect(await resolvePlace({ kind: 'city', cityWords: 'nowhere', state: 'VA' }, read)).toEqual({
      status: 'not-found',
    });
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
