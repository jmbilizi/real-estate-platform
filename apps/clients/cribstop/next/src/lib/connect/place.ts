import {
  citySegment,
  isCitySegment,
  type ListingType,
  neighborhoodKey,
  slugify,
} from '@cribstop/property-contracts';

/**
 * Connect places (#1076). A place is a city or a neighborhood that the listing data holds. Members
 * cannot create one. The place key is the identity that later posts attach to. A path slug is for
 * display only, because two cities can share a neighborhood slug.
 */

export type Place =
  | {
      readonly kind: 'city';
      readonly city: string;
      readonly state: string;
      /** `state|city`, lower case. */
      readonly key: string;
      readonly label: string;
      readonly path: string;
    }
  | {
      readonly kind: 'neighborhood';
      readonly name: string;
      readonly city: string;
      readonly state: string;
      /** `neighborhoodKey(...)`: `state|city|name`, lower case. */
      readonly key: string;
      readonly label: string;
      readonly path: string;
      readonly cityPath: string;
    };

const escapePart = (part: string): string =>
  part.toLowerCase().replace(/%/g, '%25').replace(/\|/g, '%7C');

/** The key of a city place. It has two parts, so it never equals a neighborhood key. */
export function cityKey(parts: { state: string; city: string }): string {
  return [parts.state, parts.city].map(escapePart).join('|');
}

export function cityPlacePath(city: string, state: string): string {
  return `/connect/${citySegment(city, state)}`;
}

export function neighborhoodPlacePath(name: string, city: string, state: string): string {
  return `${cityPlacePath(city, state)}/${slugify(name)}-neighborhood`;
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

export function neighborhoodPlace(name: string, city: string, state: string): Place {
  return {
    kind: 'neighborhood',
    name,
    city,
    state,
    key: neighborhoodKey({ state, city, name }),
    label: `${name}, ${city}`,
    path: neighborhoodPlacePath(name, city, state),
    cityPath: cityPlacePath(city, state),
  };
}

export type PlaceSegments =
  | { readonly kind: 'city'; readonly cityWords: string; readonly state: string }
  | {
      readonly kind: 'neighborhood';
      readonly cityWords: string;
      readonly state: string;
      readonly slug: string;
    };

const NEIGHBORHOOD_SEGMENT = /^([a-z0-9]+(?:-[a-z0-9]+)*)-neighborhood$/;

/**
 * Parses the path segments below `/connect`. Returns null for a segment that cannot name a place,
 * and the route answers 404. The words are lower case. The loader resolves them to real names.
 */
export function parsePlaceSegments(
  citySeg: string,
  neighborhoodSeg?: string,
): PlaceSegments | null {
  const city = citySeg.toLowerCase();
  if (!isCitySegment(city)) return null;
  const tokens = city.split('-');
  const state = (tokens[tokens.length - 1] as string).toUpperCase();
  const cityWords = tokens.slice(0, -1).join(' ');
  if (neighborhoodSeg === undefined) return { kind: 'city', cityWords, state };
  const match = NEIGHBORHOOD_SEGMENT.exec(neighborhoodSeg.toLowerCase());
  if (!match) return null;
  return { kind: 'neighborhood', cityWords, state, slug: match[1] as string };
}

/** The listing types a row covers. Each row title names its type. */
export const ROW_TYPES = ['sale', 'rent'] as const satisfies readonly ListingType[];
export type RowType = (typeof ROW_TYPES)[number];

/** Cards a row holds. A row shows its own cards and never pages. */
export const ROW_PAGE_SIZE = 12;

export const ROW_KINDS = ['new', 'price-cuts', 'open-houses'] as const;
export type RowKind = (typeof ROW_KINDS)[number];

/** The listings filter each row kind adds. */
export const ROW_FILTERS: Readonly<Record<RowKind, Readonly<Record<string, string>>>> = {
  new: { listedWithinDays: '7' },
  'price-cuts': { priceReduced: 'true' },
  'open-houses': { openHouse: 'true' },
};

const KIND_LABEL: Record<RowKind, string> = {
  new: 'New this week',
  'price-cuts': 'Price cuts',
  'open-houses': 'Upcoming open houses',
};

const TYPE_LABEL: Record<RowType, string> = { sale: 'homes for sale', rent: 'rentals' };

export function rowTitle(kind: RowKind, type: RowType): string {
  return `${KIND_LABEL[kind]}: ${TYPE_LABEL[type]}`;
}

export function rowId(kind: RowKind, type: RowType): string {
  return `connect-${kind}-${type}`;
}
