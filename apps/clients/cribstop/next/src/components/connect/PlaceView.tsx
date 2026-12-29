import Link from 'next/link';
import AreaLinks from '@/components/AreaLinks';
import JsonLd from '@/components/JsonLd';
import { searchPath } from '@cribstop/property-contracts';
import { BRAND } from '@/lib/brand';
import { formatDate } from '@/lib/format';
import { timeZoneForState } from '@/lib/time-zone';
import { publishableOrigin } from '@/lib/publishable-origin';
import { breadcrumbJsonLd, type Crumb } from '@/lib/zip-page';
import {
  attributionLine,
  countLine,
  FAIR_HOUSING_TEXT,
  noChangesText,
  POSTS_TEXT,
} from '@/lib/connect/copy';
import type { PlaceFreshness, PlaceLinks, PlaceRow } from '@/lib/connect/load';
import type { Place } from '@/lib/connect/place';
import ConnectWaitlist from './ConnectWaitlist';
import PlaceLinkList from './PlaceLinkList';
import PlaceRows from './PlaceRows';
import RetryButton from './RetryButton';

export function placeCrumbs(place: Place): Crumb[] {
  const city: Crumb = {
    name: `${place.city}, ${place.state}`,
    path: `/connect/${place.path.split('/')[2]}`,
  };
  const base: Crumb[] = [
    { name: 'Home', path: '/' },
    { name: BRAND.pillars.connect, path: '/connect' },
  ];
  return place.kind === 'city'
    ? [...base, city]
    : [...base, city, { name: place.name, path: place.path }];
}

/** Server component. The first HTML holds the rows, so a crawler and a slow phone both read them. */
export default function PlaceView({
  place,
  activeCount,
  freshness,
  rows,
  neighborhoods,
}: {
  place: Place;
  activeCount: number | null;
  freshness: PlaceFreshness | null;
  rows: readonly PlaceRow[];
  neighborhoods: PlaceLinks | null;
}) {
  const crumbs = placeCrumbs(place);
  const ld = breadcrumbJsonLd(publishableOrigin(), crumbs);
  const figure = countLine(place, activeCount, freshness);
  const anyListing = rows.some((row) => row.status === 'ok' && row.listings.length > 0);
  const anyFailed = rows.some((row) => row.status === 'failed');
  const empty = !anyListing && !anyFailed;
  const timeZone = timeZoneForState(place.state);
  const searchLinks = (['homes-for-sale', 'homes-for-rent'] as const).map((segment) => ({
    segment,
    href: searchPath(
      place.kind === 'city'
        ? { kind: 'city', city: place.city, state: place.state }
        : { kind: 'neighborhood', name: place.name, city: place.city, state: place.state },
      segment,
    ),
    label: segment === 'homes-for-sale' ? 'Homes for sale' : 'Homes for rent',
  }));

  return (
    <div className="min-h-screen bg-white pb-16">
      {ld ? <JsonLd data={ld} /> : null}
      <header className="page-gutter mx-auto max-w-6xl pt-8 sm:pt-10">
        <AreaLinks crumbs={crumbs} nearby={[]} heading="" navLabel="" />
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-ink">
          {place.label}
        </h1>
        <p className="mt-1 text-lg text-ink-muted">Home activity this week</p>
        {figure && <p className="mt-2 max-w-2xl text-sm text-ink-body">{figure}</p>}
        <ul className="mt-4 flex flex-wrap gap-2">
          {searchLinks.map((link) => (
            <li key={link.segment}>
              <Link href={link.href} className="btn-secondary inline-flex min-h-11 items-center">
                {`${link.label} in ${place.label}`}
              </Link>
            </li>
          ))}
        </ul>
      </header>

      <div className="mx-auto max-w-6xl">
        {empty ? (
          <section className="page-gutter pt-8" aria-labelledby="no-changes-h">
            <h2 id="no-changes-h" className="sr-only">
              Home changes this week
            </h2>
            <p className="rounded-lg border border-surface-border bg-surface-soft p-5 text-sm text-ink-body">
              {noChangesText(place)}
            </p>
          </section>
        ) : (
          <PlaceRows rows={rows} />
        )}

        {place.kind === 'city' && neighborhoods && (
          <PlaceLinkList
            heading={`Neighborhoods in ${place.city}`}
            note="Ordered by active listing count, then by name. Counts include homes for sale and rentals."
            links={neighborhoods}
            navLabel="Neighborhoods"
          />
        )}

        {place.kind === 'neighborhood' && (
          <p className="page-gutter pt-8 text-sm">
            <Link href={place.cityPath} className="underline hover:text-ink">
              {`All of ${place.city}, ${place.state}`}
            </Link>
          </p>
        )}

        <section className="page-gutter pt-10" aria-labelledby="posts-h">
          <h2 id="posts-h" className="font-display text-xl font-semibold tracking-tight">
            Posts
          </h2>
          <p className="mb-4 mt-1 max-w-xl text-sm text-ink-muted">{POSTS_TEXT}</p>
          <ConnectWaitlist />
        </section>

        <footer className="page-gutter pt-10 text-xs text-ink-muted">
          <p>
            <span className="text-sm font-semibold text-ink-body">{BRAND.brokerage}</span>
            {freshness && (
              <>
                {' · '}
                <time
                  dateTime={freshness.asOf}
                >{`Updated ${formatDate(freshness.asOf, timeZone)}`}</time>
              </>
            )}
            {` · ${attributionLine(freshness)}`}
          </p>
          <p className="mt-2">
            {FAIR_HOUSING_TEXT}{' '}
            <Link href="/fair-housing" className="underline hover:text-ink">
              Fair Housing statement
            </Link>
          </p>
        </footer>
      </div>
    </div>
  );
}

/** A failed place lookup. It is a retry state, never "not found". */
export function PlaceError() {
  return (
    <div className="mx-auto max-w-lg px-6 py-16 text-center" role="alert">
      <h1 className="text-xl font-semibold tracking-tight text-ink">
        We could not load this place
      </h1>
      <p className="mt-2 text-sm text-ink-muted">The listing data did not answer. Try again.</p>
      <div className="mt-6 flex justify-center">
        <RetryButton />
      </div>
    </div>
  );
}
