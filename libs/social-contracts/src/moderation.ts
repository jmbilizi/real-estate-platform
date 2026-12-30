import { z } from 'zod';

export const REPORT_REASONS = [
  'housing_discrimination',
  'harassment',
  'private_information',
  'spam',
  'danger',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** Reports from this many different accounts hide the content until staff decide. */
export const REPORTS_TO_HIDE = 3;

export const reportRequestSchema = z.object({ reason: z.enum(REPORT_REASONS) }).strict();
export type ReportRequest = z.infer<typeof reportRequestSchema>;

export const reportResponseSchema = z.object({ reported: z.literal(true) });
export type ReportResponse = z.infer<typeof reportResponseSchema>;

/**
 * What the author sees about the review of their own content. Nobody else gets it.
 * `under_review`: hidden until staff decide. `restored` and `removed`: the decision of staff.
 */
export const reviewSchema = z
  .object({
    state: z.enum(['under_review', 'restored', 'removed']),
    reason: z
      .string()
      .nullable()
      .describe(
        'Under review: why, in plain words, when a text check held the text. Otherwise null. After a decision: the reason of staff.',
      ),
  })
  .nullable();
export type Review = z.infer<typeof reviewSchema>;

export const REASON_MAX = 500;
export const REMOVED_BY_STAFF_TITLE = 'Post removed by staff';

export const decisionRequestSchema = z
  .object({
    decision: z.enum(['restore', 'remove']),
    reason: z.string().trim().min(1).max(REASON_MAX),
  })
  .strict();
export type DecisionRequest = z.infer<typeof decisionRequestSchema>;

export const decisionResponseSchema = z.object({
  decision: z.enum(['restore', 'remove']),
  reason: z.string(),
  decidedAt: z.string(),
  alreadyDecided: z.boolean().describe('True when staff decided earlier. This is that decision.'),
});
export type DecisionResponse = z.infer<typeof decisionResponseSchema>;

export const queueItemSchema = z.object({
  kind: z.enum(['post', 'reply']),
  id: z.string().uuid(),
  place: z.object({ placeKey: z.string(), label: z.string() }),
  title: z.string().nullable().describe('Null for a reply.'),
  body: z.string(),
  authorName: z.string().nullable(),
  createdAt: z.string(),
  reviewAt: z.string(),
  reportCount: z.number().int(),
  reasons: z.record(z.string(), z.number().int()).describe('Reports by reason.'),
  holdClasses: z.array(z.string()).describe('Classes that the text check matched. Empty if none.'),
  housing: z
    .boolean()
    .describe(
      'True when a report names housing discrimination, or the text check matched a housing class.',
    ),
  authorHistory: z.object({ removed: z.number().int(), restored: z.number().int() }),
});
export type QueueItem = z.infer<typeof queueItemSchema>;

export const queueResponseSchema = z.object({
  items: z.array(queueItemSchema).describe('Housing discrimination first, then oldest first.'),
  nextOffset: z.number().int().nullable(),
});
export type QueueResponse = z.infer<typeof queueResponseSchema>;
