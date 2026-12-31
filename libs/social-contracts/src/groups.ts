import { z } from 'zod';

export const GROUP_KINDS = ['city', 'neighborhood', 'professional', 'topic'] as const;
export const groupKindSchema = z.enum(GROUP_KINDS);
export type GroupKind = z.infer<typeof groupKindSchema>;

/** A group that an account joined. */
export const groupSchema = z.object({
  groupKey: z
    .string()
    .describe(
      'A city or neighborhood group uses the place key of the listing data: `state|city` or `state|city|neighborhood`, lower case. Other groups use a slug.',
    ),
  kind: groupKindSchema,
  name: z.string(),
});
export type Group = z.infer<typeof groupSchema>;

/** A group that anyone reads in the list of open groups. */
export const groupSummarySchema = z.object({
  groupKey: z.string(),
  kind: z.enum(['professional', 'topic']),
  name: z.string(),
  summary: z.string(),
});
export type GroupSummary = z.infer<typeof groupSummarySchema>;

export const groupsResponseSchema = z.object({
  groups: z.array(groupSummarySchema).describe('Open professional and topic groups, in order.'),
});
export type GroupsResponse = z.infer<typeof groupsResponseSchema>;
