import { envInt } from '../shared/env';
import { parsePlaceKey } from './place-key';

export type PlaceLookup =
  | { kind: 'found'; placeKind: 'city' | 'neighborhood'; label: string }
  | { kind: 'unknown' }
  | { kind: 'unavailable' };

export interface PlaceDirectory {
  /** Confirms that the listing data holds the place. Never rejects. */
  lookup(placeKey: string): Promise<PlaceLookup>;
}

const PAGE_SIZE = 100;
/** At most 1,000 neighborhoods of one city. A larger city is out of scope for now. */
const MAX_PAGES = 10;

interface NeighborhoodRow {
  key?: unknown;
  name?: unknown;
  city?: unknown;
  state?: unknown;
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

interface Suggestion {
  kind?: unknown;
  name?: unknown;
  state?: unknown;
}

/**
 * Reads `GET /listings/suggest` for a city, as the web city page does. The first read uses every
 * word. If it misses, a second read uses the first word only. The slug picks the city in both.
 */
async function findCity(
  options: { baseUrl: string; timeoutMs: number },
  city: string,
  state: string,
): Promise<PlaceLookup> {
  const spoken = city.replace(/-/g, ' ').trim();
  const words = spoken.split(/\s+/);
  const queries = [spoken, words[0] as string].filter(
    (q, i, all) => q.length >= 2 && all.indexOf(q) === i,
  );
  for (const q of queries) {
    const url = new URL('/listings/suggest', options.baseUrl);
    url.searchParams.set('q', q);
    url.searchParams.set('limit', '10');
    const response = await fetch(url, { signal: AbortSignal.timeout(options.timeoutMs) });
    if (response.status === 400) return { kind: 'unknown' };
    if (!response.ok) {
      console.warn(`Place lookup answered ${response.status}.`);
      return { kind: 'unavailable' };
    }
    const body = (await response.json()) as { suggestions?: unknown };
    if (!Array.isArray(body.suggestions)) return { kind: 'unavailable' };
    const hit = (body.suggestions as Suggestion[]).find(
      (s) =>
        s.kind === 'city' &&
        typeof s.name === 'string' &&
        typeof s.state === 'string' &&
        s.state.toLowerCase() === state &&
        slug(s.name) === slug(city),
    );
    // The key is the listing slug, so one city has one key and one group.
    if (hit && slug(hit.name as string) !== city) return { kind: 'unknown' };
    if (hit) {
      return {
        kind: 'found',
        placeKind: 'city',
        label: `${hit.name as string}, ${state.toUpperCase()}`,
      };
    }
  }
  return { kind: 'unknown' };
}

/**
 * A city is a place when `GET /listings/suggest` names it. A neighborhood is a place when
 * `GET /listings/neighborhoods` holds it. No other source names a place, so nobody can create
 * one here.
 */
export function createPropertyPlaceDirectory(options: {
  baseUrl: string;
  timeoutMs: number;
}): PlaceDirectory {
  return {
    async lookup(placeKey) {
      const parsed = parsePlaceKey(placeKey);
      if (parsed === null) return { kind: 'unknown' };
      try {
        if (parsed.kind === 'city') return await findCity(options, parsed.city, parsed.state);
        // A city can hold more neighborhoods than one page. Page until the key shows or the rows end.
        for (let page = 0; page < MAX_PAGES; page++) {
          const url = new URL('/listings/neighborhoods', options.baseUrl);
          url.searchParams.set('place', `${parsed.city}, ${parsed.state.toUpperCase()}`);
          url.searchParams.set('minCount', '1');
          url.searchParams.set('limit', String(PAGE_SIZE));
          url.searchParams.set('offset', String(page * PAGE_SIZE));
          const response = await fetch(url, { signal: AbortSignal.timeout(options.timeoutMs) });
          if (response.status === 400) return { kind: 'unknown' };
          if (!response.ok) {
            console.warn(`Place lookup answered ${response.status}.`);
            return { kind: 'unavailable' };
          }
          const body = (await response.json()) as { results?: unknown; total?: unknown };
          if (!Array.isArray(body.results)) return { kind: 'unavailable' };
          const rows = (body.results as NeighborhoodRow[]).filter(
            (row) => typeof row.city === 'string' && typeof row.name === 'string',
          );
          const row = rows.find((candidate) => candidate.key === placeKey);
          if (row !== undefined) {
            const label = `${row.name as string}, ${row.city as string}`;
            return { kind: 'found', placeKind: 'neighborhood', label };
          }
          const total = typeof body.total === 'number' ? body.total : 0;
          if ((page + 1) * PAGE_SIZE >= total) break;
        }
        return { kind: 'unknown' };
      } catch (error) {
        console.warn('Place lookup failed.', error);
        return { kind: 'unavailable' };
      }
    },
  };
}

export function placeDirectoryFromEnv(): PlaceDirectory {
  return createPropertyPlaceDirectory({
    baseUrl: process.env.PROPERTY_SERVICE_URL ?? 'http://property-service-svc:3002',
    timeoutMs: envInt('PROPERTY_SERVICE_TIMEOUT_MS', 2000),
  });
}
