import Link from 'next/link';

/** A place the listing data does not hold. It never shows another place. */
export default function ConnectPlaceNotFound() {
  return (
    <div className="mx-auto max-w-lg px-6 py-16 text-center">
      <h1 className="text-xl font-semibold tracking-tight text-ink">Place not found</h1>
      <p className="mt-2 text-sm text-ink-muted">
        Places come from listing data. We found no listings for this place.
      </p>
      <Link href="/connect" className="btn-primary mt-6 inline-flex min-h-11 items-center">
        Find a place
      </Link>
    </div>
  );
}
