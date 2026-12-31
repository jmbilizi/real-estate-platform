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

const text = (max: number) => z.string().trim().min(1).max(max);
const iconSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(40);

/** What staff read. `updatedAt` is the version: send it back with a change. */
export const staffCategorySchema = publicChildCategorySchema.extend({
  parentId: z.uuid().nullable(),
  sortOrder: z.number().int(),
  openForProviders: z.boolean(),
  openForConsumers: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const staffCategoryListSchema = z.object({ categories: z.array(staffCategorySchema) });

const editable = {
  name: text(80),
  summary: text(300),
  icon: iconSchema,
  sortOrder: z.number().int().min(0).max(100000),
  parentId: z.uuid().nullable(),
  engagementModel: engagementModelSchema,
  licenceRule: licenceRuleSchema,
  settlementService: z.boolean(),
  openForProviders: z.boolean(),
  openForConsumers: z.boolean(),
};

/** A new category is closed to providers and consumers until staff open it. */
export const createCategoryBodySchema = z.strictObject({
  slug: categorySlugSchema,
  name: editable.name,
  summary: editable.summary,
  engagementModel: editable.engagementModel,
  icon: editable.icon.default('default'),
  sortOrder: editable.sortOrder.default(0),
  parentId: editable.parentId.default(null),
  licenceRule: editable.licenceRule.default('none'),
  settlementService: editable.settlementService.default(false),
  openForProviders: editable.openForProviders.default(false),
  openForConsumers: editable.openForConsumers.default(false),
});
export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;

/** No `slug`: it never changes. A body that names it fails. */
export const updateCategoryBodySchema = z.strictObject({
  updatedAt: z.iso.datetime(),
  ...Object.fromEntries(Object.entries(editable).map(([key, value]) => [key, value.optional()])),
} as { updatedAt: z.ZodISODateTime } & {
  [K in keyof typeof editable]: z.ZodOptional<(typeof editable)[K]>;
});
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;
