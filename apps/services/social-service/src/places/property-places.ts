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
      const url = new URL('/listings/neighborhoods', options.baseUrl);
      url.searchParams.set('place', `${parsed.city}, ${parsed.state.toUpperCase()}`);
      url.searchParams.set('minCount', '1');
      url.searchParams.set('limit', '100');
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(options.timeoutMs) });
        if (response.status === 400) return { kind: 'unknown' };
        if (!response.ok) {
          console.warn(`Place lookup answered ${response.status}.`);
          return { kind: 'unavailable' };
        }
        const body = (await response.json()) as { results?: unknown };
        if (!Array.isArray(body.results)) return { kind: 'unavailable' };
        const rows = (body.results as NeighborhoodRow[]).filter(
          (row) => typeof row.city === 'string' && typeof row.name === 'string',
        );
        if (parsed.kind === 'city') {
          const row = rows[0];
          return row === undefined
            ? { kind: 'unknown' }
            : {
                kind: 'found',
                placeKind: 'city',
                label: `${row.city as string}, ${parsed.state.toUpperCase()}`,
              };
        }
        const row = rows.find((candidate) => candidate.key === placeKey);
        return row === undefined
          ? { kind: 'unknown' }
          : {
              kind: 'found',
              placeKind: 'neighborhood',
              label: `${row.name as string}, ${row.city as string}`,
            };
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
