import { VALID_LICENCE } from '../providers/decision';

/**
 * A service is public only while all of these hold. `l` is the service, `p` its provider and `c`
 * its category. A hidden service leaves every result and every read at once, with no job.
 * - The service has an approved copy and staff did not close it.
 * - The provider has an approved copy and is public.
 * - The category is open for consumers.
 * - The provider holds the category in its approved copy.
 * - A category with licence rule `required` has a licence that staff checked as valid and that did
 *   not expire.
 */
export const VISIBLE = `l.is_public AND l.published IS NOT NULL
  AND p.is_public AND p.published IS NOT NULL
  AND c.open_for_consumers
  AND EXISTS (SELECT 1 FROM services.service_provider_categories pc
               WHERE pc.provider_id = p.id AND pc.category_id = l.category_id AND pc.copy = 'published')
  AND (c.licence_rule <> 'required' OR EXISTS (
        SELECT 1 FROM services.service_provider_credentials cr
         WHERE cr.provider_id = p.id AND cr.category_id = l.category_id AND ${VALID_LICENCE}))`;

/** The lowest price of the approved offerings: free, then the lowest amount, then a quote. */
export const LOWEST_PRICE = `SELECT o.price_type, o.amount_cents
  FROM services.service_offerings o
 WHERE o.listing_id = l.id AND o.copy = 'published'
 ORDER BY CASE o.price_type WHEN 'free' THEN 0 WHEN 'quote' THEN 2 ELSE 1 END, o.amount_cents, o.position
 LIMIT 1`;
