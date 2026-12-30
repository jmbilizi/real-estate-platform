import { neighborhoodKey, type Suggestion } from '@cribstop/property-contracts';
import { suggestPrefix } from '@/lib/where-suggest';

const escapePart = (part: string): string =>
  part.toLowerCase().replace(/%/g, '%25').replace(/\|/g, '%7C');

/** `state|city`, lower case. It has two parts, so it never equals a neighborhood key. */
export function cityPlaceKey(city: string, state: string): string {
  return [state, city].map(escapePart).join('|');
}

export interface PickedPlace {
  key: string;
  label: string;
}

/** A city or neighborhood suggestion as a service place. A ZIP is not a place of this list. */
export function placeFromSuggestion(s: Suggestion): PickedPlace | null {
  if (s.kind === 'city')
    return { key: cityPlaceKey(s.name, s.state), label: `${s.name}, ${s.state}` };
  if (s.kind === 'neighborhood') {
    return {
      key: neighborhoodKey({ state: s.state, city: s.city, name: s.name }),
      label: `${s.name}, ${s.city}, ${s.state}`,
    };
  }
  return null;
}

const unescapePart = (part: string): string => part.replace(/%7C/g, '|').replace(/%25/g, '%');
const title = (text: string): string =>
  text.replace(/(^|[\s-])([a-z])/g, (_m, a, b) => a + b.toUpperCase());

/** A readable label for a stored key. The key holds lower case only, so words get capitals. */
export function labelOfPlaceKey(key: string): string {
  const [state = '', city = '', name] = key.split('|').map(unescapePart);
  const place = name === undefined ? title(city) : `${title(name)}, ${title(city)}`;
  return `${place}, ${state.toUpperCase()}`;
}

export type PlaceSearch = { status: 'ok'; places: PickedPlace[] } | { status: 'unavailable' };

/**
 * Cities and neighborhoods for typed text, from `/api/listings/suggest`. It reads the raw
 * `Suggestion` rows. The search bar maps the same rows to a geocoder shape, which has no `kind`,
 * so do not feed this picker from that helper.
 */
export async function searchPlaces(
  typed: string,
  fetcher: typeof fetch = fetch,
): Promise<PlaceSearch> {
  const prefix = suggestPrefix(typed);
  if (prefix.length < 2) return { status: 'ok', places: [] };
  try {
    const response = await fetcher(`/api/listings/suggest?q=${encodeURIComponent(prefix)}`);
    if (!response.ok) return { status: 'unavailable' };
    const body = (await response.json()) as { suggestions?: Suggestion[] };
    if (!Array.isArray(body.suggestions)) return { status: 'unavailable' };
    const places = body.suggestions
      .map(placeFromSuggestion)
      .filter((p): p is PickedPlace => p !== null);
    return { status: 'ok', places };
  } catch {
    return { status: 'unavailable' };
  }
}
