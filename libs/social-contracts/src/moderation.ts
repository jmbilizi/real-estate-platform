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
    reason: z.string().nullable().describe('The reason of staff. Null while under review.'),
  })
  .nullable();
export type Review = z.infer<typeof reviewSchema>;
