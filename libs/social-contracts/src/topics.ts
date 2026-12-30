import { z } from 'zod';
import { groupKindSchema } from './groups';

export const topicSlugSchema = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lower case words joined by hyphens.');

/** A topic as a post shows it. */
export const topicInfoSchema = z.object({ slug: topicSlugSchema, name: z.string() });
export type TopicInfo = z.infer<typeof topicInfoSchema>;

export const topicsQuerySchema = z.object({ kind: groupKindSchema.optional() }).strict();

export const topicsResponseSchema = z.object({
  topics: z.array(topicInfoSchema).describe('Open topics, in order.'),
});
export type TopicsResponse = z.infer<typeof topicsResponseSchema>;

/** One group with the topics a post in it may use. */
export const groupDetailSchema = z.object({
  groupKey: z.string(),
  kind: groupKindSchema,
  name: z.string(),
  summary: z.string(),
  open: z.boolean(),
  topics: z.array(topicInfoSchema).describe('Open topics that this group kind uses, in order.'),
});
export type GroupDetail = z.infer<typeof groupDetailSchema>;
