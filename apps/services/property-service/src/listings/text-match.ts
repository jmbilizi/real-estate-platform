import type { SearchRequest } from '@cribstop/property-contracts';
import { collapseCondition, LISTINGS_SUBJECT, VIEW_SUBJECT } from './collapse';
import { TEXT_VIEW_SQL } from './count-source';
import type { buildSearchQuery } from './search-query';

type TextPlan = ReturnType<typeof buildSearchQuery>;

/** #1050. The collapse of a fenced scope. A `property_type` in the fence would be read for every row. */
export const FENCED_COLLAPSE = collapseCondition({
  ...VIEW_SUBJECT,
  propertyType: LISTINGS_SUBJECT.propertyType,
});

/** `OFFSET 0` fences the scope, so the planner prices its scan without the conditions outside. */
export const fenced = (from: string, scope: string, order = ''): string =>
  `(SELECT v.* FROM ${from} WHERE ${scope}${order} OFFSET 0) v`;

/** #1065. The indexes of migration 074 can serve this request. */
export function isLiveTextSearch(request: SearchRequest, plan: TextPlan): boolean {
  return (
    request.listingType !== 'sold' &&
    request.status.length > 0 &&
    plan.text !== null &&
    !request.boundary &&
    !request.area
  );
}

/** Up to this span in degrees, the coordinate index reads fewer pages than the text indexes. */
const NARROW_VIEWPORT_DEGREES = 0.1;

/**
 * #1070. True when the viewport is tested on the matches only. The text indexes hold no
 * coordinates, so a wide viewport inside the fence would read the heap for each live record.
 */
function testsViewportLast({ bounds }: SearchRequest): boolean {
  return (
    bounds !== undefined &&
    (bounds.north - bounds.south > NARROW_VIEWPORT_DEGREES ||
      bounds.east - bounds.west > NARROW_VIEWPORT_DEGREES)
  );
}

/**
 * #1065. The cards of a live text search, as a `FROM` and `WHERE` over `v`. The first fence applies
 * the other filters, so the planner prices the scan without the address lookups and stays on
 * `idx_listings_live_text`. The text match runs on the rows that leave it.
 */
function textCards(plan: TextPlan, scope: string, order = ''): string {
  const rows = fenced(TEXT_VIEW_SQL, scope);
  return `${fenced(rows, plan.text ?? 'TRUE', order)} WHERE ${FENCED_COLLAPSE}`;
}

/**
 * #1070. `plan.where` for a reader of `listing_search_v`, such as the map or a ZIP or broker group.
 * A live text search finds its ids in the text indexes first, so only the matches read the view.
 * Without this, the view reads the heap for every live record. The array keeps the planner on the
 * primary key.
 */
export function viewWhere(request: SearchRequest, plan: TextPlan): string {
  if (!isLiveTextSearch(request, plan)) {
    return plan.where;
  }
  const last = testsViewportLast(request) ? plan.viewport : null;
  const scope = last === null ? plan.filters : plan.filtersWithoutViewport;
  const matches = `v.id = ANY(ARRAY(SELECT v.id FROM ${textCards(plan, scope)}))`;
  return last === null ? matches : `${matches}\n  AND ${last}`;
}

/** The `FROM` and `WHERE` of a live text search in the list, for the count and for the page. */
export function listTextCards(request: SearchRequest, plan: TextPlan, order = ''): string {
  return testsViewportLast(request)
    ? `listing_search_v v WHERE ${viewWhere(request, plan)}`
    : textCards(plan, plan.filters, order);
}
