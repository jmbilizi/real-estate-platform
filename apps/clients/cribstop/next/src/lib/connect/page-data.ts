import { cache } from 'react';
import { loadFreshness, type PlaceResolution, resolvePlace } from './load';
import { parsePlaceSegments } from './place';

/** One resolution per render pass: `generateMetadata` and the page share it. */
export const resolveRoute = cache(
  async (city: string, neighborhood: string | undefined): Promise<PlaceResolution> => {
    const segments = parsePlaceSegments(city, neighborhood);
    if (!segments) return { status: 'not-found' };
    return resolvePlace(segments);
  },
);

export const freshness = cache(async () => loadFreshness().catch(() => null));
