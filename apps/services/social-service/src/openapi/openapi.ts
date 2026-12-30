import { z } from 'zod';
import {
  createPostRequestSchema,
  createReplyRequestSchema,
  decisionRequestSchema,
  decisionResponseSchema,
  editPostRequestSchema,
  errorBodySchema,
  feedResponseSchema,
  joinPlaceRequestSchema,
  memberResponseSchema,
  postSchema,
  queueResponseSchema,
  repliesResponseSchema,
  replySchema,
  reportRequestSchema,
  reportResponseSchema,
  updateMemberRequestSchema,
} from '@social/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType): unknown => z.toJSONSchema(value, { target: 'openapi-3.0' });

const PLACE_KEY = {
  name: 'placeKey',
  in: 'path',
  required: true,
  description: 'URL-encoded place key: `state|city` or `state|city|neighborhood`, lower case.',
  schema: { type: 'string' },
};
const POST_ID = {
  name: 'postId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const REPLY_ID = {
  name: 'replyId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const ref = (name: string): unknown => ({ $ref: `#/components/schemas/${name}` });
const json = (name: string): unknown => ({
  description: 'OK',
  content: { 'application/json': { schema: ref(name) } },
});
const body = (name: string): unknown => ({
  required: false,
  content: { 'application/json': { schema: ref(name) } },
});
const ERROR_RESPONSE = (description: string): unknown => ({
  description,
  content: { 'application/json': { schema: ref('ErrorBody') } },
});
const ERRORS = {
  '400': ERROR_RESPONSE('The request is not valid.'),
  '401': ERROR_RESPONSE('Signed out.'),
  '404': ERROR_RESPONSE('Not found.'),
  '503': ERROR_RESPONSE('A service that this route needs does not answer.'),
};

/**
 * Generated from `@social/contracts`. Add each public route to `paths`. `openapi.spec.ts`
 * compares this document with the live router.
 */
export function toOpenApiDocument(): OpenApiDocument {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Social Service',
      version: '1.0.0',
      description: 'Community places, posts and replies.',
    },
    paths: {
      '/connect/me': {
        get: {
          summary: 'The caller as a Connect member, with the joined places.',
          responses: { '200': json('MemberResponse'), ...ERRORS },
        },
        patch: {
          summary: 'Sets the public name: the first name and a last initial.',
          requestBody: body('UpdateMemberRequest'),
          responses: { '200': { description: 'The public name is saved.' }, ...ERRORS },
        },
      },
      '/connect/places/{placeKey}/membership': {
        put: {
          summary:
            'Joins a place. The first join stores the place and confirms the public name. Up to 20 places.',
          parameters: [PLACE_KEY],
          requestBody: body('JoinPlaceRequest'),
          responses: {
            '200': { description: 'The account had joined already.' },
            '201': { description: 'The account joined the place.' },
            '409': ERROR_RESPONSE('The account is at the limit of 20 places.'),
            ...ERRORS,
          },
        },
        delete: {
          summary: 'Leaves a place.',
          parameters: [PLACE_KEY],
          responses: { '204': { description: 'The account left the place.' }, ...ERRORS },
        },
      },
      '/connect/places/{placeKey}/posts': {
        get: {
          summary:
            'The feed of a place, newest activity first. A signed-out caller gets the place name and the post count only.',
          parameters: [
            PLACE_KEY,
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50 } },
          ],
          responses: { '200': json('FeedResponse'), '404': ERRORS['404'], '503': ERRORS['503'] },
        },
        post: {
          summary:
            'Writes a post. Needs CONNECT_POSTING_ENABLED, a joined place and a public name.',
          parameters: [PLACE_KEY],
          requestBody: body('CreatePostRequest'),
          responses: {
            '201': json('Post'),
            '403': ERROR_RESPONSE('Posting is closed, or the caller has not joined or confirmed.'),
            '409': ERROR_RESPONSE('The member has no public name.'),
            '429': ERROR_RESPONSE('The daily limit of posts.'),
            ...ERRORS,
          },
        },
      },
      '/connect/posts/{postId}': {
        patch: {
          summary: 'Edits a post of the caller within 15 minutes of writing it.',
          parameters: [POST_ID],
          requestBody: body('EditPostRequest'),
          responses: {
            '200': json('Post'),
            '403': ERROR_RESPONSE('Posting is closed.'),
            '409': ERROR_RESPONSE('The edit window is over.'),
            ...ERRORS,
          },
        },
        delete: {
          summary: 'Deletes a post of the caller.',
          parameters: [POST_ID],
          responses: {
            '204': { description: 'The post is deleted.' },
            '403': ERROR_RESPONSE('Posting is closed.'),
            ...ERRORS,
          },
        },
      },
      '/connect/posts/{postId}/replies': {
        get: {
          summary: 'The replies to a post, oldest first. Needs a signed-in caller.',
          parameters: [
            POST_ID,
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
          ],
          responses: { '200': json('RepliesResponse'), ...ERRORS },
        },
        post: {
          summary:
            'Replies to a post. Needs CONNECT_POSTING_ENABLED, a joined place and a public name.',
          parameters: [POST_ID],
          requestBody: body('CreateReplyRequest'),
          responses: {
            '201': json('Reply'),
            '403': ERROR_RESPONSE('Posting is closed, or the caller has not joined or confirmed.'),
            '409': ERROR_RESPONSE('The member has no public name.'),
            '429': ERROR_RESPONSE('The daily limit of replies.'),
            ...ERRORS,
          },
        },
      },
      '/connect/replies/{replyId}': {
        patch: {
          summary: 'Edits a reply of the caller within 15 minutes of writing it.',
          parameters: [REPLY_ID],
          requestBody: body('CreateReplyRequest'),
          responses: {
            '200': json('Reply'),
            '403': ERROR_RESPONSE('Posting is closed.'),
            '409': ERROR_RESPONSE('The edit window is over.'),
            ...ERRORS,
          },
        },
        delete: {
          summary: 'Deletes a reply of the caller.',
          parameters: [REPLY_ID],
          responses: {
            '204': { description: 'The reply is deleted.' },
            '403': ERROR_RESPONSE('Posting is closed.'),
            ...ERRORS,
          },
        },
      },
      '/connect/posts/{postId}/report': {
        post: {
          summary:
            'Reports a post for one reason. Three accounts, or one housing discrimination report, hide it until staff decide.',
          parameters: [POST_ID],
          requestBody: body('ReportRequest'),
          responses: {
            '201': json('ReportResponse'),
            '403': ERROR_RESPONSE('The email is not confirmed, or the content is the caller own.'),
            '409': ERROR_RESPONSE('The caller already reported it.'),
            ...ERRORS,
          },
        },
      },
      '/connect/replies/{replyId}/report': {
        post: {
          summary:
            'Reports a reply for one reason. Three accounts, or one housing discrimination report, hide it until staff decide.',
          parameters: [REPLY_ID],
          requestBody: body('ReportRequest'),
          responses: {
            '201': json('ReportResponse'),
            '403': ERROR_RESPONSE('The email is not confirmed, or the content is the caller own.'),
            '409': ERROR_RESPONSE('The caller already reported it.'),
            ...ERRORS,
          },
        },
      },
      '/connect/moderation/queue': {
        get: {
          summary:
            'Content under review, housing discrimination first, then oldest first. Staff only: Admin, SuperAdmin, Moderator.',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0 } },
          ],
          responses: { '200': json('QueueResponse'), ...ERRORS },
        },
      },
      '/connect/moderation/{kind}/{id}/decision': {
        post: {
          summary:
            'Restores or removes content under review. The first decision stands: a second call returns it. Staff only.',
          parameters: [
            {
              name: 'kind',
              in: 'path',
              required: true,
              schema: { type: 'string', enum: ['post', 'reply'] },
            },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          requestBody: body('DecisionRequest'),
          responses: {
            '200': json('DecisionResponse'),
            '403': ERROR_RESPONSE('Not staff, or the content or a report is the caller own.'),
            ...ERRORS,
          },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        MemberResponse: schema(memberResponseSchema),
        UpdateMemberRequest: schema(updateMemberRequestSchema),
        JoinPlaceRequest: schema(joinPlaceRequestSchema),
        Post: schema(postSchema),
        Reply: schema(replySchema),
        QueueResponse: schema(queueResponseSchema),
        DecisionRequest: schema(decisionRequestSchema),
        DecisionResponse: schema(decisionResponseSchema),
        ReportRequest: schema(reportRequestSchema),
        ReportResponse: schema(reportResponseSchema),
        RepliesResponse: schema(repliesResponseSchema),
        CreateReplyRequest: schema(createReplyRequestSchema),
        FeedResponse: schema(feedResponseSchema),
        CreatePostRequest: schema(createPostRequestSchema),
        EditPostRequest: schema(editPostRequestSchema),
      },
    },
  };
}
