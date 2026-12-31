import Link from 'next/link';
import { trackEvent } from '@/lib/analytics';
import { cityPlace, neighborhoodPlace } from '@/lib/connect/place';
import { titleCasePlace } from '@/lib/listing-format';
import type { ListingDetailView } from '@/lib/api/listings';

/**
 * #1166. One quiet link to the Connect page of the home's place. The place comes from fields the
 * page already shows, so a withheld address changes neither the text nor the URL. A Connect page
 * lists active listings only, so a home with another status gets no link: it could lead to a 404.
 */
export default function ConnectPlaceLink({
  listing,
}: {
  listing: Pick<ListingDetailView, 'status' | 'neighborhood' | 'city' | 'state'>;
}) {
  if (listing.status !== 'Active') return null;
  const city = titleCasePlace(listing.city);
  const place = listing.neighborhood
    ? neighborhoodPlace(titleCasePlace(listing.neighborhood), city, listing.state)
    : cityPlace(city, listing.state);
  return (
    <p>
      <Link
        href={place.path}
        className="underline hover:text-ink"
        onClick={() =>
          trackEvent('ui_click', { surface: 'detail', props: { element_id: 'connect_place_link' } })
        }
      >
        {`What is new in ${place.label}`}
      </Link>
    </p>
  );
}
