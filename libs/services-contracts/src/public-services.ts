import { z } from 'zod';
import { categorySlugSchema } from './categories';
import { CURRENCY, placeModeSchema, priceTypeSchema } from './listings';
import { placeKeySchema } from './providers';

export const SEARCH_LIMIT_DEFAULT = 20;
export const SEARCH_LIMIT_MAX = 50;

/**
 * The order of a result list. `daily_rotation`: by `md5(service id + the UTC date)`, then by id.
 * It is the same for everyone on one day and it changes the next day, so no service holds a place.
 * No staff field, no price, no plan and no payment changes it. The date is in the cursor, so a
 * page never repeats or skips a row while a person reads the list across midnight.
 */
export const SEARCH_ORDER = 'daily_rotation';

/** A query string value is a string. A repeated key is refused. */
export const searchQuerySchema = z.strictObject({
  category: categorySlugSchema,
  place: placeKeySchema,
  priceType: priceTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(SEARCH_LIMIT_MAX).default(SEARCH_LIMIT_DEFAULT),
  cursor: z
    .string()
    .max(200)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

/**
 * The lowest price of the approved offerings: free, then the lowest amount, then a quote. Amounts
 * compare as plain numbers, so an hourly price and a fixed price rank by their cents. With a
 * `priceType` filter, the card shows the lowest price of that type.
 */
export const lowestPriceSchema = z.object({
  priceType: priceTypeSchema,
  amountCents: z.number().int().nullable(),
  currency: z.literal(CURRENCY),
});

export const publicCategoryRefSchema = z.object({
  slug: z.string(),
  name: z.string(),
  /** The page shows the referral disclosure of PRD 6.4 when it is true. */
  settlementService: z.boolean(),
});

/** One card. It holds no account id, no contact data and no staff note. */
export const searchRowSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  category: publicCategoryRefSchema,
  providerName: z.string(),
  lowestPrice: lowestPriceSchema,
  placeMode: placeModeSchema,
});

export const searchPageSchema = z.object({
  order: z.literal(SEARCH_ORDER),
  services: z.array(searchRowSchema),
  nextCursor: z.string().nullable(),
});
export type SearchPage = z.infer<typeof searchPageSchema>;
