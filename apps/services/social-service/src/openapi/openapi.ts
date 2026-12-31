import { z } from 'zod';
import {
  createGroupRequestSchema,
  createPostRequestSchema,
  createReplyRequestSchema,
  createTopicRequestSchema,
  decisionRequestSchema,
  decisionResponseSchema,
  editPostRequestSchema,
  errorBodySchema,
  feedResponseSchema,
  groupDetailSchema,
  groupsResponseSchema,
  homeFeedResponseSchema,
  joinGroupRequestSchema,
  memberResponseSchema,
  postSchema,
  queueResponseSchema,
  repliesResponseSchema,
  replySchema,
  reportRequestSchema,
  reportResponseSchema,
  staffGroupSchema,
  staffGroupsResponseSchema,
  staffTopicSchema,
  staffTopicsResponseSchema,
  topicsResponseSchema,
  updateGroupRequestSchema,
  updateMemberRequestSchema,
  updateTopicRequestSchema,
} from '@social/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType): unknown => z.toJSONSchema(value, { target: 'openapi-3.0' });

const GROUP_KEY = {
  name: 'groupKey',
  in: 'path',
  required: true,
  description:
    'URL-encoded group key. A city or neighborhood uses the place key `state|city` or `state|city|neighborhood`, lower case. A professional or topic group uses a slug.',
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
      description: 'Community groups, posts and replies.',
    },
    paths: {
      '/connect/me': {
        get: {
          summary: 'The caller as a Connect member, with the joined groups.',
          responses: { '200': json('MemberResponse'), ...ERRORS },
        },
        patch: {
          summary: 'Sets the public name: the first name and a last initial.',
          requestBody: body('UpdateMemberRequest'),
          responses: { '200': { description: 'The public name is saved.' }, ...ERRORS },
        },
      },
      '/connect/groups': {
        get: {
          summary:
            'The open professional and topic groups, with name and summary. No sign-in needed.',
          responses: { '200': json('GroupsResponse') },
        },
      },
      '/connect/groups/{groupKey}': {
        get: {
          summary:
            'One group with its name, kind, summary, state and open topics. A city or neighborhood of the listing data answers before anyone joins. No sign-in needed.',
          parameters: [GROUP_KEY],
          responses: {
            '200': json('GroupDetail'),
            '404': ERRORS['404'],
            '503': ERRORS['503'],
          },
        },
      },
      '/connect/topics': {
        get: {
          summary:
            'The open topics, in order. The optional kind keeps the topics that a group kind uses. No sign-in needed.',
          parameters: [
            {
              name: 'kind',
              in: 'query',
              schema: { type: 'string', enum: ['city', 'neighborhood', 'professional', 'topic'] },
            },
          ],
          responses: {
            '200': json('TopicsResponse'),
            '400': ERROR_RESPONSE('The kind is not valid.'),
          },
        },
      },
      '/connect/groups/{groupKey}/membership': {
        put: {
          summary:
            'Joins a group. A city or neighborhood row starts at the first join. An unknown professional or topic slug gives 404. A closed group gives 409. Up to 20 groups.',
          parameters: [GROUP_KEY],
          requestBody: body('JoinGroupRequest'),
          responses: {
            '200': { description: 'The account had joined already.' },
            '201': { description: 'The account joined the group.' },
            '409': ERROR_RESPONSE(
              'The account is at the limit of 20 groups, or the group is closed.',
            ),
            ...ERRORS,
          },
        },
        delete: {
          summary: 'Leaves a group.',
          parameters: [GROUP_KEY],
          responses: { '204': { description: 'The account left the group.' }, ...ERRORS },
        },
      },
      '/connect/feed': {
        get: {
          summary:
            'The posts of the groups that the caller joined, newest activity first, with no ranking. The group query narrows it to one joined group. A group that the caller did not join gives 404. A reply moves its post to the top, so a post that moves during a pass is not repeated.',
          parameters: [
            { name: 'group', in: 'query', schema: { type: 'string' } },
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50 } },
          ],
          responses: {
            '200': json('HomeFeedResponse'),
            '400': ERRORS['400'],
            '401': ERRORS['401'],
            '404': ERRORS['404'],
            '503': ERRORS['503'],
          },
        },
      },
      '/connect/groups/{groupKey}/posts': {
        get: {
          summary:
            'The feed of a group, newest activity first. A signed-out caller gets the group name and the post count only.',
          parameters: [
            GROUP_KEY,
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50 } },
          ],
          responses: { '200': json('FeedResponse'), '404': ERRORS['404'], '503': ERRORS['503'] },
        },
        post: {
          summary:
            'Writes a post with an open topic that the group kind uses. Needs CONNECT_POSTING_ENABLED, a joined and open group and a public name.',
          parameters: [GROUP_KEY],
          requestBody: body('CreatePostRequest'),
          responses: {
            '201': json('Post'),
            '403': ERROR_RESPONSE('Posting is closed, or the caller has not joined or confirmed.'),
            '409': ERROR_RESPONSE('The member has no public name, or the group is closed.'),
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
            'Replies to a post. Needs CONNECT_POSTING_ENABLED, a joined group and a public name.',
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
      '/connect/staff/groups': {
        get: {
          summary:
            'Every group with its state, member count and post count. Staff only: Admin, SuperAdmin, Moderator.',
          responses: { '200': json('StaffGroupsResponse'), ...ERRORS },
        },
        post: {
          summary:
            'Adds a professional or topic group. A city or neighborhood group starts at its first join. A duplicate key gives 409. Staff only.',
          requestBody: body('CreateGroupRequest'),
          responses: {
            '201': json('StaffGroup'),
            '409': ERROR_RESPONSE('The key exists.'),
            ...ERRORS,
          },
        },
      },
      '/connect/staff/groups/{groupKey}': {
        patch: {
          summary:
            'Changes name, summary, order or open state. A city or neighborhood group changes only its open state. Send the revision that you read: a stale revision gives 409. Staff only.',
          parameters: [GROUP_KEY],
          requestBody: body('UpdateGroupRequest'),
          responses: {
            '200': json('StaffGroup'),
            '409': ERROR_RESPONSE('Stale revision.'),
            ...ERRORS,
          },
        },
      },
      '/connect/staff/topics': {
        get: {
          summary: 'Every topic with its state and post count. Staff only.',
          responses: { '200': json('StaffTopicsResponse'), ...ERRORS },
        },
        post: {
          summary: 'Adds a topic. A duplicate slug gives 409. Staff only.',
          requestBody: body('CreateTopicRequest'),
          responses: {
            '201': json('StaffTopic'),
            '409': ERROR_RESPONSE('The slug exists.'),
            ...ERRORS,
          },
        },
      },
      '/connect/staff/topics/{slug}': {
        patch: {
          summary:
            'Changes name, order, group kinds or open state. A stale revision gives 409. Staff only.',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: body('UpdateTopicRequest'),
          responses: {
            '200': json('StaffTopic'),
            '409': ERROR_RESPONSE('Stale revision.'),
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
        GroupsResponse: schema(groupsResponseSchema),
        TopicsResponse: schema(topicsResponseSchema),
        GroupDetail: schema(groupDetailSchema),
        StaffGroup: schema(staffGroupSchema),
        StaffTopic: schema(staffTopicSchema),
        StaffGroupsResponse: schema(staffGroupsResponseSchema),
        StaffTopicsResponse: schema(staffTopicsResponseSchema),
        CreateGroupRequest: schema(createGroupRequestSchema),
        UpdateGroupRequest: schema(updateGroupRequestSchema),
        CreateTopicRequest: schema(createTopicRequestSchema),
        UpdateTopicRequest: schema(updateTopicRequestSchema),
        UpdateMemberRequest: schema(updateMemberRequestSchema),
        JoinGroupRequest: schema(joinGroupRequestSchema),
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
        HomeFeedResponse: schema(homeFeedResponseSchema),
        CreatePostRequest: schema(createPostRequestSchema),
        EditPostRequest: schema(editPostRequestSchema),
      },
    },
  };
}
