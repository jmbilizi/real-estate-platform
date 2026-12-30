import { citySegment, isCitySegment, type ListingType } from '@cribstop/property-contracts';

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
