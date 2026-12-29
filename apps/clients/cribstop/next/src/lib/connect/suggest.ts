import { SUGGEST_Q_MAX, type Suggestion } from '@cribstop/property-contracts';
import { suggestPrefix } from '@/lib/where-suggest';
import { cityPlace, neighborhoodPlace } from './place';

export interface PlaceSuggestion {
  readonly key: string;
  readonly label: string;
  readonly kind: 'city' | 'neighborhood';
  readonly path: string;
}

export type PlaceSuggestResult =
  | { readonly status: 'ok'; readonly places: PlaceSuggestion[] }
  | { readonly status: 'unavailable' };

/** City and neighborhood picks from our own listing data. A ZIP pick has no Connect page. */
export function toPlaceSuggestions(suggestions: readonly Suggestion[]): PlaceSuggestion[] {
  const seen = new Set<string>();
  const out: PlaceSuggestion[] = [];
  for (const s of suggestions) {
    if (s.kind === 'zip') continue;
    const place =
      s.kind === 'city' ? cityPlace(s.name, s.state) : neighborhoodPlace(s.name, s.city, s.state);
    if (seen.has(place.key)) continue;
    seen.add(place.key);
    out.push({ key: place.key, label: place.label, kind: s.kind, path: place.path });
  }
  return out;
}

export async function fetchPlaceSuggestions(
  typed: string,
  fetcher: typeof fetch = fetch,
): Promise<PlaceSuggestResult> {
  const prefix = suggestPrefix(typed).slice(0, SUGGEST_Q_MAX);
  if (prefix.length < 2) return { status: 'ok', places: [] };
  try {
    const response = await fetcher(`/api/listings/suggest?q=${encodeURIComponent(prefix)}`);
    if (!response.ok) return { status: 'unavailable' };
    const body = (await response.json()) as { suggestions?: Suggestion[] };
    if (!Array.isArray(body.suggestions)) return { status: 'unavailable' };
    return { status: 'ok', places: toPlaceSuggestions(body.suggestions) };
  } catch {
    return { status: 'unavailable' };
  }
}
