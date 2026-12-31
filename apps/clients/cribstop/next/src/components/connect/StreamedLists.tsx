import { Suspense } from 'react';
import { NEIGHBORHOODS_MIN_COUNT_DEFAULT } from '@cribstop/property-contracts';
import {
  type ConnectIndex,
  INDEX_CITY_COUNT_MAX,
  INDEX_NEIGHBORHOODS_MAX,
  loadCityNeighborhoods,
  loadConnectIndex,
  loadFreshness,
  type PlaceLinks,
} from '@/lib/connect/load';
import { BRAND } from '@/lib/brand';
import { timeZoneForState } from '@/lib/time-zone';
import { formatDate } from '@/lib/format';
import type { Place } from '@/lib/connect/place';
import PlaceLinkList from './PlaceLinkList';

/**
 * The lists below stream in after the page shell. Their read groups every listing of a place by
 * neighborhood. On a cold cache it can take seconds, and the page must not wait on it. A failed
 * read shows a retry in place of the list.
 */
function ListSkeleton({ label }: { label: string }) {
  return (
    <section className="page-gutter pt-8" role="status" aria-live="polite">
      <span className="sr-only">{`Loading ${label}`}</span>
      <div
        aria-hidden="true"
        className="h-7 w-56 max-w-full rounded bg-surface-soft skeleton-fill"
      />
      <div aria-hidden="true" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((n) => (
          <div key={n} className="h-[46px] rounded-lg bg-surface-soft skeleton-fill" />
        ))}
      </div>
    </section>
  );
}

export async function CityNeighborhoods({ place }: { place: Place }) {
  const [links, freshness] = await Promise.all([
    loadCityNeighborhoods(place).catch((): PlaceLinks => ({ status: 'failed' })),
    loadFreshness().catch(() => null),
  ]);
  const asOf = freshness
    ? ` as of ${formatDate(freshness.asOf, timeZoneForState(place.state))}`
    : '';
  return (
    <PlaceLinkList
      heading={`Neighborhoods in ${place.city}`}
      note={`Neighborhoods with ${NEIGHBORHOODS_MIN_COUNT_DEFAULT} or more active listings, ordered by count, then by name. Counts are active listings${asOf}, homes for sale and rentals together.`}
      showCounts={freshness !== null}
      links={links}
      navLabel="Neighborhoods"
    />
  );
}

export function CityNeighborhoodsSlot({ place }: { place: Place }) {
  return (
    <Suspense fallback={<ListSkeleton label="neighborhoods" />}>
      <CityNeighborhoods place={place} />
    </Suspense>
  );
}

export async function IndexLists() {
  const [index, freshness] = await Promise.all([
    loadConnectIndex().catch(
      (): ConnectIndex => ({ neighborhoods: { status: 'failed' }, cities: { status: 'failed' } }),
    ),
    loadFreshness().catch(() => null),
  ]);
  // Both lists come from one read. One failure shows one retry card.
  if (index.cities.status === 'failed' && index.neighborhoods.status === 'failed') {
    return (
      <PlaceLinkList
        heading="Cities and neighborhoods"
        note=""
        links={{ status: 'failed' }}
        navLabel="Places"
      />
    );
  }
  const asOf = freshness ? formatDate(freshness.asOf) : null;
  const counts = asOf
    ? `Counts are active listings as of ${asOf}, homes for sale and rentals together.`
    : 'The feed date is unavailable, so no counts show.';
  const cityNote = `Up to ${INDEX_CITY_COUNT_MAX} cities that hold the largest neighborhoods, highest count first. Use Find a place for any other city. ${counts}`;
  const neighborhoodNote = `Up to ${INDEX_NEIGHBORHOODS_MAX} neighborhoods in ${BRAND.licensedStates} with the most active listings, highest count first. ${counts}`;
  return (
    <>
      <PlaceLinkList
        heading="Cities"
        note={cityNote}
        links={index.cities}
        navLabel="Cities"
        showCounts={freshness !== null}
      />
      <PlaceLinkList
        heading="Neighborhoods"
        note={neighborhoodNote}
        links={index.neighborhoods}
        navLabel="Neighborhoods"
        showCounts={freshness !== null}
      />
    </>
  );
}

export function IndexListsSlot() {
  return (
    <Suspense fallback={<ListSkeleton label="places" />}>
      <IndexLists />
    </Suspense>
  );
}
