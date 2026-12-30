import { BRAND } from '@/lib/brand';
import { formatDate } from '@/lib/format';
import { timeZoneForState } from '@/lib/time-zone';
import type { PlaceFreshness } from './load';
import type { Place } from './place';

/**
 * Copy of a Connect place page (#1076). Each sentence comes from a figure or from a fixed rule. No
 * sentence describes a place by its people, schools, safety or character, and none ranks a place.
 */

export const noChangesText = (place: Place) =>
  `No new listings this week, price cuts or upcoming open houses are on record for ${place.label}.`;

export const POSTS_TEXT =
  'Posting is not open yet. Join the waitlist and we tell you when it opens.';

export const FAIR_HOUSING_TEXT =
  'Places come from listing data. Members cannot create a place. Cribstop follows the Fair Housing Act.';

export function countNoun(count: number): string {
  return count === 1 ? 'active listing' : 'active listings';
}

export function formatCount(count: number): string {
  return `${count.toLocaleString('en-US')} ${countNoun(count)}`;
}

/** What the count covers, and as of when. Null when no feed date is known: the page shows no figure. */
export function countLine(
  place: Place,
  count: number | null,
  freshness: PlaceFreshness | null,
): string | null {
  if (count === null || freshness === null) return null;
  const date = formatDate(freshness.asOf, timeZoneForState(place.state));
  return `As of ${date}, ${place.label} has ${formatCount(count)}, homes for sale and rentals together.`;
}

export function attributionLine(freshness: PlaceFreshness | null): string {
  if (freshness === null) return 'Each listing names its listing broker.';
  return freshness.sources.includes('brightMLS')
    ? 'Listing information provided by Bright MLS. Each listing names its listing broker. Deemed reliable but not guaranteed.'
    : 'Each listing names its listing broker.';
}

export const placeTitle = (place: Place) =>
  `New listings, price cuts and open houses in ${place.label} · ${BRAND.brokerage}`;

export function placeDescription(place: Place, freshness: PlaceFreshness | null): string {
  const source = freshness?.sources.includes('brightMLS') ? ' Source: Bright MLS.' : '';
  return `New listings, price cuts and upcoming open houses in ${place.label}, for sale and for rent.${source}`;
}
