import { headers } from 'next/headers';
import {
  type ListingCardRow,
  type ListingsEnvelope,
  listingsMetaSchema,
  type ListingSource,
  type NeighborhoodRow,
  neighborhoodsResponseSchema,
  slugify,
  suggestResponseSchema,
} from '@cribstop/property-contracts';
import { BRAND } from '@/lib/brand';
import { clientIpOf, proxyListingsRead } from '@/app/api/_lib/listings-gateway';
import {
  cityPlace,
  neighborhoodPlace,
  type Place,
  type PlaceSegments,
  ROW_FILTERS,
  ROW_KINDS,
  ROW_PAGE_SIZE,
  ROW_TYPES,
  rowId,
  type RowKind,
  rowTitle,
  type RowType,
} from './place';

/**
 * Server reads for Connect places (#1076). Every read goes through the shared web read cache, so a
 * page costs the Property API one query per distinct request in a minute or five. A read returns
 * `null` when it fails. A failure never reads as "no match". Each read stands alone, so one failed
 * row leaves the others on the page.
 *
 * **Server modules only.** It reads `API_GATEWAY_URL`.
 */
export type Read = (path: string, query: URLSearchParams) => Promise<unknown | null>;

export const gatewayRead: Read = async (path, query) => {
  try {
    const clientIp = clientIpOf(await headers());
    const response = await proxyListingsRead(path, query.toString(), { cache: true, clientIp });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
};

/** The service already validates its answer. This checks only the parts the page reads. */
function asEnvelope(body: unknown): ListingsEnvelope | null {
  const value = body as Partial<ListingsEnvelope> | null;
  return value && Array.isArray(value.results) && typeof value.total === 'number'
    ? (value as ListingsEnvelope)
    : null;
}

export type PlaceFreshness = { readonly asOf: string; readonly sources: readonly ListingSource[] };

/** Feed date and sources. Null when either is missing, and the page then shows no figure. */
export async function loadFreshness(read: Read = gatewayRead): Promise<PlaceFreshness | null> {
  const parsed = listingsMetaSchema.safeParse(await read('/meta', new URLSearchParams()));
  if (!parsed.success) return null;
  const asOf = parsed.data.lastSyncedAt ?? parsed.data.dataUpdatedAt;
  if (!asOf || parsed.data.sources.length === 0) return null;
  return { asOf, sources: parsed.data.sources };
}

export type PlaceResolution =
  | {
      readonly status: 'found';
      readonly place: Place;
      /** Active listings, sale and rent together. Null when the read failed. */
      readonly activeCount: number | null;
    }
  | { readonly status: 'not-found' }
  | { readonly status: 'error' };

const sameWords = (a: string, b: string) => slugify(a) === slugify(b);

/**
 * The city as the listing data spells it. Null: read failed. Undefined: no such city.
 *
 * A slug drops punctuation ("Mt. Airy" is `mt-airy`), and the suggest read matches a name prefix.
 * The first read uses every word. If it misses, a second read uses the first word only. The exact
 * match on the slug picks the city in both.
 */
async function resolveCity(
  read: Read,
  cityWords: string,
  state: string,
): Promise<string | null | undefined> {
  const queries = [cityWords, cityWords.split(' ')[0] as string].filter(
    (q, i, all) => q.length >= 2 && all.indexOf(q) === i,
  );
  for (const q of queries) {
    const body = await read('/suggest', new URLSearchParams({ q, limit: '10' }));
    const parsed = suggestResponseSchema.safeParse(body);
    if (!parsed.success) return null;
    const hit = parsed.data.suggestions.find(
      (s) => s.kind === 'city' && s.state === state && sameWords(s.name, cityWords),
    );
    if (hit) return hit.name;
  }
  return undefined;
}

/**
 * Matches a path to a place that the listing data holds. A place with no match is `not-found`.
 * A failed read is `error`, never `not-found`, so a crawler keeps the URL.
 */
export async function resolvePlace(
  segments: PlaceSegments,
  read: Read = gatewayRead,
): Promise<PlaceResolution> {
  const city = await resolveCity(read, segments.cityWords, segments.state);
  if (city === null) return { status: 'error' };
  if (city === undefined) return { status: 'not-found' };

  if (segments.kind === 'city') {
    const body = await read(
      '/',
      new URLSearchParams({
        city,
        state: segments.state,
        status: 'Active',
        page: '1',
        pageSize: '1',
      }),
    );
    return {
      status: 'found',
      place: cityPlace(city, segments.state),
      activeCount: asEnvelope(body)?.total ?? null,
    };
  }

  const body = await read(
    '/neighborhoods',
    new URLSearchParams({
      slug: segments.slug,
      city,
      state: segments.state,
      status: 'Active',
      minCount: '1',
      limit: '5',
    }),
  );
  const parsed = neighborhoodsResponseSchema.safeParse(body);
  if (!parsed.success) return { status: 'error' };
  const row = parsed.data.results.find(
    (r) => r.state === segments.state && sameWords(r.city, city) && r.slug === segments.slug,
  );
  if (!row) return { status: 'not-found' };
  return {
    status: 'found',
    place: neighborhoodPlace(row.name, row.city, row.state),
    activeCount: row.total,
  };
}

export type PlaceRow =
  | {
      readonly id: string;
      readonly kind: RowKind;
      readonly type: RowType;
      readonly title: string;
      readonly status: 'ok';
      readonly listings: ListingCardRow[];
    }
  | {
      readonly id: string;
      readonly kind: RowKind;
      readonly type: RowType;
      readonly title: string;
      readonly status: 'failed';
    };

function placeQuery(place: Place): URLSearchParams {
  const query = new URLSearchParams({ city: place.city, state: place.state, status: 'Active' });
  if (place.kind === 'neighborhood') query.set('neighborhood', place.name);
  return query;
}

/**
 * The six rows of a place: three kinds for each of sale and rent. Reads run in parallel. Each
 * reads a short page with `skipTotal`, because a row never shows a total.
 */
export async function loadPlaceRows(place: Place, read: Read = gatewayRead): Promise<PlaceRow[]> {
  const jobs = ROW_KINDS.flatMap((kind) => ROW_TYPES.map((type) => ({ kind, type })));
  return Promise.all(
    jobs.map(async ({ kind, type }): Promise<PlaceRow> => {
      const query = placeQuery(place);
      query.set('listingType', type);
      for (const [key, value] of Object.entries(ROW_FILTERS[kind])) query.set(key, value);
      query.set('sort', 'newest');
      query.set('page', '1');
      query.set('pageSize', String(ROW_PAGE_SIZE));
      query.set('skipTotal', 'true');
      const envelope = asEnvelope(await read('/', query));
      const base = { id: rowId(kind, type), kind, type, title: rowTitle(kind, type) };
      return envelope
        ? { ...base, status: 'ok', listings: envelope.results }
        : { ...base, status: 'failed' };
    }),
  );
}

export interface PlaceLink {
  readonly name: string;
  readonly detail: string | null;
  readonly count: number | null;
  readonly path: string;
  readonly key: string;
}

export type PlaceLinks =
  | { readonly status: 'ok'; readonly links: PlaceLink[] }
  | { readonly status: 'failed' };

const toNeighborhoodLink = (row: NeighborhoodRow, withCity: boolean): PlaceLink => {
  const place = neighborhoodPlace(row.name, row.city, row.state);
  return {
    name: row.name,
    detail: withCity ? `${row.city}, ${row.state}` : null,
    count: row.total,
    path: place.path,
    key: place.key,
  };
};

async function readNeighborhoods(
  read: Read,
  query: URLSearchParams,
): Promise<{ rows: NeighborhoodRow[]; total: number } | null> {
  query.set('status', 'Active');
  query.set('order', 'count');
  const parsed = neighborhoodsResponseSchema.safeParse(await read('/neighborhoods', query));
  return parsed.success ? { rows: parsed.data.results, total: parsed.data.total } : null;
}

/** The most rows that one read gives. Baltimore holds more, so a city needs more than one read. */
const NEIGHBORHOOD_PAGE = 100;
const NEIGHBORHOOD_PAGES_MAX = 10;

/**
 * The neighborhoods of a city, by active listing count and then by name. The API leaves out one with
 * fewer than `NEIGHBORHOODS_MIN_COUNT_DEFAULT` listings. With them, the
 * list of Baltimore more than doubles.
 */
export async function loadCityNeighborhoods(
  place: Place,
  read: Read = gatewayRead,
): Promise<PlaceLinks> {
  const page = (index: number) =>
    readNeighborhoods(
      read,
      new URLSearchParams({
        city: place.city,
        state: place.state,
        limit: String(NEIGHBORHOOD_PAGE),
        offset: String(index * NEIGHBORHOOD_PAGE),
      }),
    );
  const first = await page(0);
  if (!first) return { status: 'failed' };
  const pages = Math.min(Math.ceil(first.total / NEIGHBORHOOD_PAGE), NEIGHBORHOOD_PAGES_MAX);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) => page(index + 1)),
  );
  // A cut list looks complete, so one failed page fails the list.
  if (rest.includes(null)) return { status: 'failed' };
  // A count can change between two reads and move a row to the next page.
  const byKey = new Map(
    [first, ...rest].flatMap((part) => part?.rows ?? []).map((row) => [row.key, row]),
  );
  const links = [...byKey.values()]
    .map((row) => toNeighborhoodLink(row, false))
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.name.localeCompare(b.name));
  return { status: 'ok', links };
}

/** How many cities the index page reads a count for. */
export const INDEX_CITY_COUNT_MAX = 8;
export const INDEX_NEIGHBORHOODS_MAX = 24;

export interface ConnectIndex {
  readonly neighborhoods: PlaceLinks;
  readonly cities: PlaceLinks;
}

/**
 * The places on `/connect`, in the licensed states only, as on the home page. One read per state,
 * because the API takes one state. The cities are the cities of the largest neighborhoods. Each city count is its own exact read, so a city
 * count is never a sum of neighborhood counts.
 */
export async function loadConnectIndex(read: Read = gatewayRead): Promise<ConnectIndex> {
  const perState = await Promise.all(
    BRAND.licensedStateCodes.map((state) =>
      readNeighborhoods(read, new URLSearchParams({ state, limit: String(NEIGHBORHOOD_PAGE) })),
    ),
  );
  if (perState.includes(null))
    return { neighborhoods: { status: 'failed' }, cities: { status: 'failed' } };
  const rows = perState
    .flatMap((found) => found?.rows ?? [])
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const neighborhoods = rows
    .slice(0, INDEX_NEIGHBORHOODS_MAX)
    .map((row) => toNeighborhoodLink(row, true));
  const seen = new Map<string, { city: string; state: string }>();
  for (const row of rows) {
    const key = `${row.state}|${row.city}`.toLowerCase();
    if (!seen.has(key)) seen.set(key, { city: row.city, state: row.state });
  }
  const candidates = [...seen.values()].slice(0, INDEX_CITY_COUNT_MAX);
  const counted = await Promise.all(
    candidates.map(async ({ city, state }) => {
      const envelope = asEnvelope(
        await read(
          '/',
          new URLSearchParams({ city, state, status: 'Active', page: '1', pageSize: '1' }),
        ),
      );
      const place = cityPlace(city, state);
      return {
        name: place.label,
        detail: null,
        count: envelope?.total ?? null,
        path: place.path,
        key: place.key,
      };
    }),
  );
  const cities = [...counted].sort(
    (a, b) => (b.count ?? -1) - (a.count ?? -1) || a.name.localeCompare(b.name),
  );
  return {
    neighborhoods: { status: 'ok', links: neighborhoods },
    cities: { status: 'ok', links: cities },
  };
}
