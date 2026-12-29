import { ListingCardSkeleton } from '@/components/listing/ListingStates';

/** Shown while a place loads. It reserves the shape of a title and one row. */
export default function ConnectPlaceLoading() {
  return (
    <div className="min-h-screen bg-white" role="status" aria-live="polite">
      <span className="sr-only">Loading this place</span>
      <div className="page-gutter mx-auto max-w-6xl pt-10">
        <div className="h-9 w-64 max-w-full skeleton-fill rounded bg-surface-soft" />
        <div className="mt-3 h-5 w-48 max-w-full skeleton-fill rounded bg-surface-soft" />
        <div className="mt-8 flex gap-3 overflow-hidden" aria-hidden="true">
          {[0, 1, 2, 3].map((n) => (
            <ListingCardSkeleton key={n} />
          ))}
        </div>
      </div>
    </div>
  );
}
