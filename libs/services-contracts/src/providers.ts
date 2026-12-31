import { z } from 'zod';

export const PROVIDER_STATUSES = [
  'draft',
  'pending_review',
  'approved',
  'rejected',
  'unpublished',
] as const;
export const providerStatusSchema = z.enum(PROVIDER_STATUSES);
export type ProviderStatus = z.infer<typeof providerStatusSchema>;

/**
 * One key part: lower case, no raw `|`, and `%` only as `%25` or `%7C`. Inner spaces are allowed
 * (`silver spring`). A part of only spaces, a space at either end and a control character are not.
 */
const KEY_PART = /^(?:[^|%\s\p{Lu}\p{Cc}]| |%25|%7C)+$/u;
const keyPart = z
  .string()
  .max(100)
  .regex(KEY_PART)
  .refine((part) => part === part.trim(), 'No space at the start or the end.');

/**
 * A place key is `state|city` or `state|city|neighborhood` (`neighborhoodKey` of
 * `@cribstop/property-contracts`). This checks the format only. It does not look the place up.
 */
export const placeKeySchema = z
  .string()
  .max(310)
  .refine((key) => {
    const parts = key.split('|');
    return (
      (parts.length === 2 || parts.length === 3) &&
      /^[a-z]{2}$/.test(parts[0] ?? '') &&
      parts.every((part) => keyPart.safeParse(part).success)
    );
  }, 'Not a place key.');

/** Postgres text cannot hold U+0000. */
const noNul = (value: string): boolean => !value.includes('\u0000');
const text = (max: number) => z.string().trim().min(1).max(max).refine(noNul);

export const PROVIDER_PLACES_MAX = 25;
export const PROVIDER_CATEGORIES_MAX = 25;

/**
 * What a provider writes. The categories are ids of `service_categories` rows. The contract holds
 * no list of them. Strict on purpose: no field exists for a preference about customers.
 */
export const providerInputSchema = z.strictObject({
  businessName: text(120),
  about: text(1000),
  yearsInBusiness: z.number().int().min(0).max(100).optional(),
  languages: z.array(text(40)).max(10).default([]),
  categoryIds: z.array(z.uuid()).min(1).max(PROVIDER_CATEGORIES_MAX),
  servicePlaces: z.array(placeKeySchema).min(1).max(PROVIDER_PLACES_MAX),
});
export type ProviderInput = z.infer<typeof providerInputSchema>;

const dedupe = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** The same body with repeated values removed and ids in lower case. */
export function normalizeProvider(input: ProviderInput): ProviderInput {
  return {
    ...input,
    languages: dedupe(input.languages),
    categoryIds: dedupe(input.categoryIds.map((id) => id.toLowerCase())),
    servicePlaces: dedupe(input.servicePlaces),
  };
}

/** A category of a profile, as the owner reads it. `openForProviders` is false after staff close it. */
export const providerCategorySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  openForProviders: z.boolean(),
});

/** The provider the owner reads: the working copy, its status and the staff reason. */
export const ownerProviderSchema = z.object({
  id: z.uuid(),
  status: providerStatusSchema,
  profile: providerInputSchema.omit({ categoryIds: true }),
  categories: z.array(providerCategorySchema),
  /** The reason of the last staff decision, or null. */
  staffReason: z.string().nullable(),
  /** True while an approved version is public. */
  isPublic: z.boolean(),
  submittedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export type OwnerProvider = z.infer<typeof ownerProviderSchema>;
