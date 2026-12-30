import { type RequestHandler, Router } from 'express';
import {
  createReplyRequestSchema,
  EDIT_WINDOW_MINUTES,
  errorBody,
  INVALID_REQUEST_BODY,
  NOT_FOUND_BODY,
  POSTING_CLOSED_BODY,
  type RepliesResponse,
} from '@social/contracts';
import { postingOpen } from '../posts/routes';
import { decodeCursor, type PostsStore } from '../posts/store';
import { ACCOUNT_ID_PATTERN } from '../shared/account-id';
import type { IntrospectionClient } from '../shared/account-introspection';
import { callerOf, requireAccount } from '../shared/caller';
import { envInt } from '../shared/env';
import { asyncRoute } from '../shared/error-boundary';
import type { RepliesStore } from './store';

export interface RepliesDeps {
  store: RepliesStore;
  /** For the membership and the public name, which a reply needs as a post does. */
  posts: PostsStore;
  introspection: IntrospectionClient;
}

const LIST_LIMIT_DEFAULT = 50;
const LIST_LIMIT_MAX = 100;

const NOT_MEMBER = errorBody('forbidden', 'Join this group to reply in it.');
const GROUP_CLOSED = errorBody('conflict', 'This group is closed. It takes no new replies.');
const EMAIL_FIRST = errorBody('forbidden', 'Confirm your email to reply.');
const NAME_FIRST = errorBody('conflict', 'Add a public name before you reply.');
const EDIT_CLOSED = errorBody(
  'conflict',
  `A reply can be edited for ${EDIT_WINDOW_MINUTES} minutes. Delete it and write a new one.`,
);
const DAILY_LIMIT = errorBody('rate_limited', 'You reached the limit of replies for today.');

/** Replies are one level deep and follow the same switch as posts. */
export function createRepliesRouter(deps: RepliesDeps): Router {
  const router = Router();
  const signedIn = requireAccount(deps.introspection);
  const open: RequestHandler = (_req, res, next) => {
    if (postingOpen()) next();
    else res.status(403).json(POSTING_CLOSED_BODY);
  };
  const isId = (value: string | undefined): boolean => ACCOUNT_ID_PATTERN.test(value ?? '');

  router.get(
    '/connect/posts/:postId/replies',
    signedIn,
    asyncRoute(async (req, res) => {
      const postId = req.params['postId'];
      if (
        !isId(postId) ||
        (await deps.store.post(postId as string, callerOf(res).accountId)) === null
      ) {
        return res.status(404).json(NOT_FOUND_BODY);
      }
      const cursor = typeof req.query['cursor'] === 'string' ? req.query['cursor'] : null;
      if (cursor !== null && decodeCursor(cursor) === null) {
        return res.status(400).json(INVALID_REQUEST_BODY);
      }
      const asked = Number(req.query['limit']);
      const limit =
        Number.isInteger(asked) && asked > 0 ? Math.min(asked, LIST_LIMIT_MAX) : LIST_LIMIT_DEFAULT;
      const page: RepliesResponse = await deps.store.list(
        postId as string,
        callerOf(res).accountId,
        cursor,
        limit,
      );
      return res.status(200).json(page);
    }),
  );

  router.post(
    '/connect/posts/:postId/replies',
    signedIn,
    open,
    asyncRoute(async (req, res) => {
      const postId = req.params['postId'];
      const post = isId(postId)
        ? await deps.store.post(postId as string, callerOf(res).accountId)
        : null;
      if (post === null || !post.open) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = createReplyRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);

      const caller = callerOf(res);
      if (!(await deps.posts.isMember(caller.accountId, post.groupKey))) {
        return res.status(403).json(NOT_MEMBER);
      }
      if (!post.groupOpen) return res.status(409).json(GROUP_CLOSED);
      if (!caller.emailConfirmed) return res.status(403).json(EMAIL_FIRST);
      if (!(await deps.posts.publicName(caller.accountId))) return res.status(409).json(NAME_FIRST);

      const result = await deps.store.create(
        caller.accountId,
        postId as string,
        parsed.data.body,
        envInt('CONNECT_REPLIES_PER_DAY', 30),
      );
      if (result.kind === 'not-member') return res.status(403).json(NOT_MEMBER);
      if (result.kind === 'limit') return res.status(429).json(DAILY_LIMIT);
      return res.status(201).json(result.reply);
    }),
  );

  router.patch(
    '/connect/replies/:replyId',
    signedIn,
    open,
    asyncRoute(async (req, res) => {
      const replyId = req.params['replyId'];
      if (!isId(replyId)) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = createReplyRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      const result = await deps.store.edit(
        callerOf(res).accountId,
        replyId as string,
        parsed.data.body,
        EDIT_WINDOW_MINUTES,
      );
      if (result.kind === 'not-found') return res.status(404).json(NOT_FOUND_BODY);
      if (result.kind === 'closed') return res.status(409).json(EDIT_CLOSED);
      return res.status(200).json(result.reply);
    }),
  );

  // No `open` here: an author can always delete their own reply, also when posting is off.
  router.delete(
    '/connect/replies/:replyId',
    signedIn,
    asyncRoute(async (req, res) => {
      const replyId = req.params['replyId'];
      if (!isId(replyId)) return res.status(404).json(NOT_FOUND_BODY);
      const removed = await deps.store.remove(callerOf(res).accountId, replyId as string);
      return removed ? res.status(204).end() : res.status(404).json(NOT_FOUND_BODY);
    }),
  );

  return router;
}
