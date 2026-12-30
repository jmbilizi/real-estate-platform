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

/**
 * Reads `GET /listings/neighborhoods` of property-service. A city is a place when the listing
 * data holds at least one neighborhood of it. No other source names a place, so nobody can create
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
          const state = parsed.state.toUpperCase();
          const first = rows[0];
          if (parsed.kind === 'city' && first !== undefined) {
            return { kind: 'found', placeKind: 'city', label: `${first.city as string}, ${state}` };
          }
          const row = rows.find((candidate) => candidate.key === placeKey);
          if (parsed.kind === 'neighborhood' && row !== undefined) {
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
