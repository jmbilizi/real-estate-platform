import { z } from 'zod';
import { providerStatusSchema } from './providers';

/** The review states of a service are those of a provider. */
export const listingStatusSchema = providerStatusSchema;
export type ListingStatus = z.infer<typeof listingStatusSchema>;

export const PLACE_MODES = ['client_home', 'provider_place', 'remote'] as const;
export const placeModeSchema = z.enum(PLACE_MODES);

export const PRICE_TYPES = ['fixed', 'per_hour', 'from', 'quote', 'free'] as const;
export const priceTypeSchema = z.enum(PRICE_TYPES);
export type PriceType = z.infer<typeof priceTypeSchema>;

/** The price types that need an amount. `quote` and `free` carry none. */
export const PRICED_TYPES: readonly PriceType[] = ['fixed', 'per_hour', 'from'];

export const LISTINGS_MAX = 25;
export const OFFERINGS_MAX = 20;
export const CURRENCY = 'USD';
/** The highest amount of one offering: 1 000 000 dollars, in cents. */
export const AMOUNT_CENTS_MAX = 100_000_000;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\u0000'));

/** Money is an integer in cents. A float is never valid. */
export const offeringSchema = z
  .strictObject({
    name: text(80),
    description: text(500),
    included: z.array(text(120)).max(10).default([]),
    durationMinutes: z.number().int().min(5).max(1440).optional(),
    priceType: priceTypeSchema,
    amountCents: z.number().int().min(1).max(AMOUNT_CENTS_MAX).optional(),
  })
  .refine(
    (o) =>
      PRICED_TYPES.includes(o.priceType)
        ? o.amountCents !== undefined
        : o.amountCents === undefined,
    {
      message: 'fixed, per_hour and from need an amount. quote and free accept none.',
      path: ['amountCents'],
    },
  );
export type Offering = z.infer<typeof offeringSchema>;

export const offeringViewSchema = z.object({
  name: z.string(),
  description: z.string(),
  included: z.array(z.string()),
  durationMinutes: z.number().int().nullable(),
  priceType: priceTypeSchema,
  amountCents: z.number().int().nullable(),
  currency: z.literal(CURRENCY),
});

/** What an owner writes for an existing service. The category is fixed at creation. */
export const listingContentSchema = z.strictObject({
  title: text(120),
  description: text(2000),
  expertise: text(1000),
  placeMode: placeModeSchema,
  offerings: z.array(offeringSchema).min(1).max(OFFERINGS_MAX),
});
export type ListingContent = z.infer<typeof listingContentSchema>;

export const listingInputSchema = z.strictObject({
  categoryId: z.uuid(),
  ...listingContentSchema.shape,
});
export type ListingInput = z.infer<typeof listingInputSchema>;

export const ownerListingSchema = z.object({
  id: z.uuid(),
  categoryId: z.uuid(),
  status: listingStatusSchema,
  content: listingContentSchema.omit({ offerings: true }).extend({
    offerings: z.array(offeringViewSchema),
  }),
  staffReason: z.string().nullable(),
  /** An approved copy exists and the service is not closed. */
  isPublic: z.boolean(),
  /** Public now: the provider is public and holds the category in its approved copy. */
  live: z.boolean(),
  submittedAt: z.iso.datetime().nullable(),
  /** The version in milliseconds. */
  updatedAt: z.iso.datetime(),
});
export type OwnerListing = z.infer<typeof ownerListingSchema>;

export const ownerListingListSchema = z.object({
  listings: z.array(
    z.object({
      id: z.uuid(),
      categoryId: z.uuid(),
      title: z.string(),
      status: listingStatusSchema,
      live: z.boolean(),
      updatedAt: z.iso.datetime(),
    }),
  ),
});
export type OwnerListingList = z.infer<typeof ownerListingListSchema>;
