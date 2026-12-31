import { z } from 'zod';
import { groupKindSchema } from './groups';
import { publicNameSchema } from './members';
import { reviewSchema } from './moderation';
import { topicInfoSchema, topicSlugSchema } from './topics';

/** The title of a removed post that still has replies. */
export const REMOVED_POST_TITLE = 'Post removed by its author';

export const POST_TITLE_MAX = 120;
export const POST_BODY_MAX = 2000;
/** The author can edit for this long. Deleting has no limit. */
export const EDIT_WINDOW_MINUTES = 15;

export const createPostRequestSchema = z
  .object({
    topic: topicSlugSchema.describe('The slug of an open topic that the group kind uses.'),
    title: z.string().trim().min(1).max(POST_TITLE_MAX),
    body: z.string().trim().min(1).max(POST_BODY_MAX),
  })
  .strict();
export type CreatePostRequest = z.infer<typeof createPostRequestSchema>;

export const editPostRequestSchema = createPostRequestSchema
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field.');
export type EditPostRequest = z.infer<typeof editPostRequestSchema>;

export const postSchema = z.object({
  id: z.string().uuid(),
  topic: topicInfoSchema,
  title: z.string(),
  body: z.string(),
  authorName: publicNameSchema.nullable(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  lastActivityAt: z.string(),
  mine: z.boolean().describe('True when the caller wrote the post. It never names the author.'),
  replyCount: z.number().int(),
  review: reviewSchema.describe('Only the author sees it.'),
  removed: z
    .boolean()
    .describe('True for a deleted post that still has replies. The title says it was removed.'),
});
export type Post = z.infer<typeof postSchema>;

export const feedResponseSchema = z.object({
  group: z.object({
    groupKey: z.string(),
    kind: groupKindSchema,
    name: z.string(),
    open: z.boolean().describe('A closed group takes no new post and stays readable.'),
    postCount: z.number().int(),
  }),
  postingOpen: z.boolean(),
  posts: z.array(postSchema).describe('Empty for a signed-out caller.'),
  nextCursor: z.string().nullable(),
});
export type FeedResponse = z.infer<typeof feedResponseSchema>;

export const homePostSchema = postSchema.extend({
  group: z.object({ groupKey: z.string(), kind: groupKindSchema, name: z.string() }),
});
export type HomePost = z.infer<typeof homePostSchema>;

/**
 * The cursor holds the `lastActivityAt` and the id of the last post of the page. The next page
 * holds the posts that sort after it. A reply moves its post to the top of the list. A post that
 * a page already gave is not repeated on a later page of the same pass. A post that moves up
 * before its page is read is missing from that pass, and the next first page shows it at the top.
 */
export const homeFeedResponseSchema = z.object({
  posts: z.array(homePostSchema),
  nextCursor: z.string().nullable(),
});
export type HomeFeedResponse = z.infer<typeof homeFeedResponseSchema>;
