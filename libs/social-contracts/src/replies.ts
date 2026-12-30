import { z } from 'zod';
import { publicNameSchema } from './members';
import { reviewSchema } from './moderation';

export const REPLY_BODY_MAX = 1000;

export const createReplyRequestSchema = z
  .object({ body: z.string().trim().min(1).max(REPLY_BODY_MAX) })
  .strict();
export type CreateReplyRequest = z.infer<typeof createReplyRequestSchema>;

export const replySchema = z.object({
  id: z.string().uuid(),
  postId: z.string().uuid(),
  body: z.string(),
  authorName: publicNameSchema.nullable(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  mine: z.boolean().describe('True when the caller wrote the reply. It never names the author.'),
  review: reviewSchema.describe('Only the author sees it.'),
});
export type Reply = z.infer<typeof replySchema>;

export const repliesResponseSchema = z.object({
  replies: z.array(replySchema).describe('Oldest first.'),
  nextCursor: z.string().nullable(),
});
export type RepliesResponse = z.infer<typeof repliesResponseSchema>;
