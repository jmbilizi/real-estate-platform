import { Suspense } from 'react';
import { NEIGHBORHOODS_MIN_COUNT_DEFAULT } from '@cribstop/property-contracts';
import { loadCityNeighborhoods, loadFreshness, type PlaceLinks } from '@/lib/connect/load';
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
