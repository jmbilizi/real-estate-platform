import { citySegment, isCitySegment } from '@cribstop/property-contracts';

/**
 * Connect places (#1076). A place is a city that the listing data holds. Members cannot create
 * one. The place key is the identity that later posts attach to. A path slug is for display only.
 */

export type Place = {
  readonly kind: 'city';
  readonly city: string;
  readonly state: string;
  /** `state|city`, lower case. */
  readonly key: string;
  readonly label: string;
  readonly path: string;
};

const escapePart = (part: string): string =>
  part.toLowerCase().replace(/%/g, '%25').replace(/\|/g, '%7C');

export function cityKey(parts: { state: string; city: string }): string {
  return [parts.state, parts.city].map(escapePart).join('|');
}

export function cityPlacePath(city: string, state: string): string {
  return `/connect/${citySegment(city, state)}`;
}

export function cityPlace(city: string, state: string): Place {
  return {
    kind: 'city',
    city,
    state,
    key: cityKey({ state, city }),
    label: `${city}, ${state}`,
    path: cityPlacePath(city, state),
  };
}

export type PlaceSegments = {
  readonly kind: 'city';
  readonly cityWords: string;
  readonly state: string;
};

/**
 * Parses the path segment below `/connect`. Returns null for a segment that cannot name a place,
 * and the route answers 404. The words are lower case. The loader resolves them to a real name.
 */
export function parsePlaceSegments(citySeg: string): PlaceSegments | null {
  const city = citySeg.toLowerCase();
  if (!isCitySegment(city)) return null;
  const tokens = city.split('-');
  const state = (tokens[tokens.length - 1] as string).toUpperCase();
  return { kind: 'city', cityWords: tokens.slice(0, -1).join(' '), state };
}
