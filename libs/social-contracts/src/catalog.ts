import { z } from 'zod';
import { groupKindSchema } from './groups';
import { topicSlugSchema } from './topics';

const name = z.string().trim().min(1).max(60);
const summary = z.string().trim().max(300);
const sortOrder = z.number().int().min(0).max(100000);
const revision = z.number().int().min(1).describe('The revision that the staff member read.');
const kinds = z.array(groupKindSchema).min(1).max(4);

/** Staff add only professional and topic groups. A place group starts at the first join. */
export const createGroupRequestSchema = z
  .object({
    groupKey: z
      .string()
      .max(60)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use a slug.'),
    kind: z.enum(['professional', 'topic']),
    name,
    summary: summary.default(''),
    sortOrder: sortOrder.default(100),
  })
  .strict();
export type CreateGroupRequest = z.infer<typeof createGroupRequestSchema>;

export const updateGroupRequestSchema = z
  .object({
    revision,
    name: name.optional(),
    summary: summary.optional(),
    sortOrder: sortOrder.optional(),
    open: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 1, 'Change at least one field.');
export type UpdateGroupRequest = z.infer<typeof updateGroupRequestSchema>;

export const createTopicRequestSchema = z
  .object({ slug: topicSlugSchema, name, sortOrder: sortOrder.default(100), kinds })
  .strict();
export type CreateTopicRequest = z.infer<typeof createTopicRequestSchema>;

export const updateTopicRequestSchema = z
  .object({
    revision,
    name: name.optional(),
    sortOrder: sortOrder.optional(),
    kinds: kinds.optional(),
    open: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 1, 'Change at least one field.');
export type UpdateTopicRequest = z.infer<typeof updateTopicRequestSchema>;

export const staffGroupSchema = z.object({
  groupKey: z.string(),
  kind: groupKindSchema,
  name: z.string(),
  summary: z.string(),
  sortOrder: z.number().int(),
  open: z.boolean(),
  revision: z.number().int(),
  memberCount: z.number().int(),
  postCount: z.number().int(),
});
export type StaffGroup = z.infer<typeof staffGroupSchema>;

export const staffTopicSchema = z.object({
  slug: z.string(),
  name: z.string(),
  sortOrder: z.number().int(),
  open: z.boolean(),
  kinds: z.array(groupKindSchema),
  revision: z.number().int(),
  postCount: z.number().int(),
});
export type StaffTopic = z.infer<typeof staffTopicSchema>;

export const staffGroupsResponseSchema = z.object({ groups: z.array(staffGroupSchema) });
export const staffTopicsResponseSchema = z.object({ topics: z.array(staffTopicSchema) });
