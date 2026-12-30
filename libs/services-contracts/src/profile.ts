import { z } from 'zod';

/** The ten category ids of the web app (`categories.ts`, #1075). Keep both lists equal. */
export const SERVICE_CATEGORY_IDS = [
  'movers',
  'cleaning',
  'handyman',
  'plumbing',
  'electrical',
  'heating-cooling',
  'roofing',
  'painting',
  'landscaping',
  'general-contractor',
] as const;
export const serviceCategoryIdSchema = z.enum(SERVICE_CATEGORY_IDS);
export type ServiceCategoryId = z.infer<typeof serviceCategoryIdSchema>;

export const PROFILE_STATES = [
  'draft',
  'submitted',
  'published',
  'changes_requested',
  'unpublished',
] as const;
export const profileStateSchema = z.enum(PROFILE_STATES);
export type ProfileState = z.infer<typeof profileStateSchema>;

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

const trimmed = (max: number): z.ZodString => z.string().trim().min(1).max(max);

export const licenseSchema = z.strictObject({
  type: trimmed(60),
  number: trimmed(40).optional(),
  state: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
});

const websiteSchema = z
  .string()
  .trim()
  .max(200)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '';
    } catch {
      return false;
    }
  }, 'Not a web address.');

/** Strict on purpose: no field exists for a preference about customers. */
export const profileInputSchema = z.strictObject({
  businessName: trimmed(120),
  about: trimmed(1000),
  categories: z.array(serviceCategoryIdSchema).min(1).max(SERVICE_CATEGORY_IDS.length),
  servicePlaces: z.array(placeKeySchema).min(1).max(25),
  license: licenseSchema.optional(),
  website: websiteSchema.optional(),
});
export type ProfileInput = z.infer<typeof profileInputSchema>;

/** Staff recorded this check against the official register. It is not a "verified" mark. */
export const licenseCheckedSchema = z.object({
  checkedOn: z.iso.date(),
  register: z.string(),
});
export type LicenseChecked = z.infer<typeof licenseCheckedSchema>;

/** The profile the owner reads: the working copy, its state and the staff reason. */
export const ownerProfileSchema = z.object({
  id: z.uuid(),
  state: profileStateSchema,
  profile: profileInputSchema,
  /** The reason of the last staff decision, or null. */
  staffReason: z.string().nullable(),
  /** Present only when staff recorded a check of the license now in the profile. */
  licenseChecked: licenseCheckedSchema.nullable(),
  /** True while a published version is public. */
  isPublic: z.boolean(),
  submittedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export type OwnerProfile = z.infer<typeof ownerProfileSchema>;

const dedupe = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** The same profile body, with repeated categories and places removed. */
export function normalizeProfile(input: ProfileInput): ProfileInput {
  return {
    ...input,
    categories: dedupe(input.categories),
    servicePlaces: dedupe(input.servicePlaces),
  };
}
