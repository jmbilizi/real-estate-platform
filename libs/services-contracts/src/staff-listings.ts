import { z } from 'zod';
import { ownerListingSchema } from './listings';

export const staffListingQueueSchema = z.object({
  listings: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      businessName: z.string(),
      categoryName: z.string(),
      submittedAt: z.iso.datetime(),
      waitingSeconds: z.number().int().min(0),
    }),
  ),
});

/**
 * What staff review. `content` is the new version. `approved` is the last approved version, or
 * null. Both carry their offerings and prices.
 */
export const staffListingSchema = ownerListingSchema.extend({
  providerId: z.uuid(),
  accountId: z.uuid(),
  businessName: z.string(),
  categoryName: z.string(),
  licenceRule: z.enum(['none', 'optional', 'required']),
  approved: ownerListingSchema.shape.content.nullable(),
});
export type StaffListing = z.infer<typeof staffListingSchema>;
