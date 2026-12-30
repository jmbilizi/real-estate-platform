/**
 * A place key is `state|city` or `state|city|name`, lower case. `%` is written `%25` and `|` is
 * written `%7C` inside a part (`neighborhoodKey` in `@cribstop/property-contracts`). This is a
 * small copy of that rule: this service does not import another service's library.
 */
export interface PlaceKey {
  kind: 'city' | 'neighborhood';
  state: string;
  city: string;
  name?: string;
}

const unescapePart = (part: string): string => part.replace(/%7C/gi, '|').replace(/%25/g, '%');

export function parsePlaceKey(key: string): PlaceKey | null {
  // The escape `%7C` keeps its upper-case hex digit, so the check leaves it out.
  const plain = key.replace(/%7C/g, '');
  if (key.length > 200 || plain !== plain.toLowerCase()) return null;
  const parts = key.split('|');
  if (parts.length !== 2 && parts.length !== 3) return null;
  const [state, city, name] = parts.map(unescapePart) as [string, string, string | undefined];
  if (!/^[a-z]{2}$/.test(state) || city.trim() === '') return null;
  if (parts.length === 2) return { kind: 'city', state, city };
  if (name === undefined || name.trim() === '') return null;
  return { kind: 'neighborhood', state, city, name };
}
