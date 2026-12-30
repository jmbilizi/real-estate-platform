import type { Review } from '@social/contracts';

/**
 * The one rule for who reads hidden content. Content under review shows to its author only.
 * Every read of a post or reply uses this fragment, so a miss is a defect in one place.
 */
export const visibleTo = (alias: string, viewer: string): string =>
  `(${alias}.review_state IS DISTINCT FROM 'under_review' OR ${alias}.author_id = ${viewer})`;

/** Content that anyone reads: not under review. Used for counts. */
export const shownToAll = (alias: string): string =>
  `${alias}.review_state IS DISTINCT FROM 'under_review'`;

/** The review columns that a row query selects. `$1` is the viewer. */
export const REVIEW_COLUMNS = (alias: string): string =>
  `CASE WHEN ${alias}.author_id = $1 THEN ${alias}.review_state END AS review_state,
   CASE WHEN ${alias}.author_id = $1 THEN ${alias}.review_reason END AS review_reason`;

export const toReview = (row: {
  review_state: string | null;
  review_reason: string | null;
}): Review =>
  row.review_state === null
    ? null
    : {
        state: row.review_state as 'under_review' | 'restored' | 'removed',
        reason: row.review_reason,
      };
