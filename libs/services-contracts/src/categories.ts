import { z } from 'zod';

/** How a consumer engages a category (PRD 5.1). Code depends on these four values. */
export const ENGAGEMENT_MODELS = ['booking', 'lead', 'quote', 'mentorship'] as const;
export const engagementModelSchema = z.enum(ENGAGEMENT_MODELS);
export type EngagementModel = z.infer<typeof engagementModelSchema>;

export const LICENCE_RULES = ['none', 'optional', 'required'] as const;
export const licenceRuleSchema = z.enum(LICENCE_RULES);
export type LicenceRule = z.infer<typeof licenceRuleSchema>;

/** The format of a slug. The list of slugs is data in the `service_categories` table. */
export const categorySlugSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** What a visitor reads. The client draws `icon` and has a default for an icon it does not know. */
export const publicChildCategorySchema = z.object({
  id: z.uuid(),
  slug: categorySlugSchema,
  name: z.string(),
  summary: z.string(),
  icon: z.string(),
  engagementModel: engagementModelSchema,
  licenceRule: licenceRuleSchema,
  /** The providers do or sell a real estate settlement service. A page shows the referral disclosure (RESPA). */
  settlementService: z.boolean(),
});
export const publicCategorySchema = publicChildCategorySchema.extend({
  children: z.array(publicChildCategorySchema),
});
export const publicCategoryListSchema = z.object({ categories: z.array(publicCategorySchema) });
export type PublicChildCategory = z.infer<typeof publicChildCategorySchema>;
export type PublicCategory = z.infer<typeof publicCategorySchema>;
