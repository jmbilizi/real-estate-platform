import { z } from 'zod';
import { categorySlugSchema } from './categories';
import { credentialKindSchema } from './credentials';
import { CURRENCY, offeringViewSchema, placeModeSchema, priceTypeSchema } from './listings';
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

/** A check that staff made and that has not expired. It never holds the credential number. */
export const publicCredentialSchema = z.object({
  kind: credentialKindSchema,
  type: z.string(),
  state: z.string().nullable(),
  expiresOn: z.string().nullable(),
  checkedAt: z.iso.datetime(),
  checkRegister: z.string().nullable(),
});

/** One public service. It holds no id of the provider or the account and no contact data. */
export const publicServiceSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  expertise: z.string(),
  placeMode: placeModeSchema,
  category: publicCategoryRefSchema,
  /** In the order that the provider set. */
  offerings: z.array(offeringViewSchema),
  provider: z.object({
    businessName: z.string(),
    about: z.string(),
    yearsInBusiness: z.number().int().nullable(),
    languages: z.array(z.string()),
    servicePlaces: z.array(placeKeySchema),
    credentials: z.array(publicCredentialSchema),
  }),
  /** The other public services of this provider. */
  otherServices: z.array(
    z.object({ id: z.uuid(), title: z.string(), lowestPrice: lowestPriceSchema }),
  ),
});
export type PublicService = z.infer<typeof publicServiceSchema>;
