import { Suspense } from 'react';
import { loadCityNeighborhoods, loadConnectIndex, loadFreshness } from '@/lib/connect/load';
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
  const links = await loadCityNeighborhoods(place);
  return (
    <PlaceLinkList
      heading={`Neighborhoods in ${place.city}`}
      note="Ordered by active listing count, then by name. Counts include homes for sale and rentals."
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
  const [index, freshness] = await Promise.all([loadConnectIndex(), loadFreshness()]);
  const asOf = freshness ? formatDate(freshness.asOf) : null;
  const note = asOf
    ? `Highest count first, then by name. Counts are active listings as of ${asOf}, homes for sale and rentals together.`
    : 'Highest count first, then by name. Counts are active listings, homes for sale and rentals together.';
  return (
    <>
      <PlaceLinkList
        heading="Cities with active listings"
        note={note}
        links={index.cities}
        navLabel="Cities"
      />
      <PlaceLinkList
        heading="Neighborhoods with active listings"
        note={note}
        links={index.neighborhoods}
        navLabel="Neighborhoods"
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
