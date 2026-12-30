import { z } from 'zod';
import {
  licenseCheckedSchema,
  licenseSchema,
  placeKeySchema,
  serviceCategoryIdSchema,
} from './profile';

/**
 * A professional as the public sees one. It holds no account id, email or phone, and no field
 * about the person. `licenseChecked` is present only when staff recorded a check.
 */
export const publicProfileSchema = z.object({
  id: z.uuid(),
  businessName: z.string(),
  about: z.string(),
  categories: z.array(serviceCategoryIdSchema),
  servicePlaces: z.array(z.string()),
  license: licenseSchema.optional(),
  website: z.string().optional(),
  licenseChecked: licenseCheckedSchema.nullable(),
});
export type PublicProfile = z.infer<typeof publicProfileSchema>;

export const PUBLIC_LIST_MAX = 50;

/** Language is not a filter in this version. */
export const publicListQuerySchema = z.object({
  category: serviceCategoryIdSchema,
  place: placeKeySchema,
  limit: z.coerce.number().int().min(1).max(PUBLIC_LIST_MAX).default(20),
  cursor: z.string().max(200).optional(),
});

export const publicListSchema = z.object({
  /** The UTC day of the order. The cursor keeps it, so paging stays stable across midnight. */
  date: z.iso.date(),
  items: z.array(publicProfileSchema),
  nextCursor: z.string().nullable(),
});
export type PublicList = z.infer<typeof publicListSchema>;
