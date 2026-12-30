import { type RequestHandler, Router } from 'express';
import {
  createPostRequestSchema,
  EDIT_WINDOW_MINUTES,
  editPostRequestSchema,
  errorBody,
  type FeedResponse,
  INVALID_REQUEST_BODY,
  NOT_FOUND_BODY,
  POSTING_CLOSED_BODY,
  UNAVAILABLE_BODY,
} from '@social/contracts';
import { isLocalKey, isValidGroupKey } from '../groups/group-key';
import type { PlaceDirectory } from '../places/property-places';
import { ACCOUNT_ID_PATTERN } from '../shared/account-id';
import { credentialsOf, type IntrospectionClient } from '../shared/account-introspection';
import { callerOf, requireAccount } from '../shared/caller';
import { envInt } from '../shared/env';
import { asyncRoute } from '../shared/error-boundary';
import type { TopicsStore } from '../topics/store';
import { decodeCursor, type PostsStore } from './store';

export interface PostsDeps {
  store: PostsStore;
  topics: TopicsStore;
  places: PlaceDirectory;
  introspection: IntrospectionClient;
}

const FEED_LIMIT_DEFAULT = 20;
const FEED_LIMIT_MAX = 50;

/** Read at each request, so the setting closes every write at once. */
export const postingOpen = (): boolean => process.env.CONNECT_POSTING_ENABLED === 'true';

const NOT_MEMBER = errorBody('forbidden', 'Join this group to post in it.');
const GROUP_CLOSED = errorBody('conflict', 'This group is closed. It takes no new posts.');
const BAD_TOPIC = errorBody(
  'invalid_request',
  'This topic is unknown, closed, or not used by this kind of group.',
);
const EMAIL_FIRST = errorBody('forbidden', 'Confirm your email to post.');
const NAME_FIRST = errorBody('conflict', 'Add a public name before you post.');
const EDIT_CLOSED = errorBody(
  'conflict',
  `A post can be edited for ${EDIT_WINDOW_MINUTES} minutes. Delete it and write a new one.`,
);
const DAILY_LIMIT = errorBody('rate_limited', 'You reached the limit of posts for today.');

/** Routes for posts. A signed-out caller reads the group name and the post count only. */
export function createPostsRouter(deps: PostsDeps): Router {
  const router = Router();
  const signedIn = requireAccount(deps.introspection);

  const open: RequestHandler = (_req, res, next) => {
    if (postingOpen()) next();
    else res.status(403).json(POSTING_CLOSED_BODY);
  };

  router.get(
    '/connect/groups/:groupKey/posts',
    asyncRoute(async (req, res) => {
      const groupKey = req.params['groupKey'] ?? '';
      if (!isValidGroupKey(groupKey)) return res.status(404).json(NOT_FOUND_BODY);
      res.set('Cache-Control', 'private, no-store');

      const outcome = await deps.introspection.introspect(credentialsOf(req));
      if (outcome.kind === 'unavailable') {
        return res.set('Retry-After', '2').status(503).json(UNAVAILABLE_BODY);
      }

      // A professional or topic slug without a row is unknown. Property-service is not called.
      let group = await deps.store.group(groupKey);
      if (group === null) {
        if (!isLocalKey(groupKey)) return res.status(404).json(NOT_FOUND_BODY);
        const found = await deps.places.lookup(groupKey);
        if (found.kind === 'unavailable') {
          return res.set('Retry-After', '2').status(503).json(UNAVAILABLE_BODY);
        }
        if (found.kind === 'unknown') return res.status(404).json(NOT_FOUND_BODY);
        group = { groupKey, kind: found.placeKind, name: found.label, open: true, postCount: 0 };
      }

      const body: FeedResponse = {
        group,
        postingOpen: postingOpen(),
        posts: [],
        nextCursor: null,
      };
      if (outcome.kind === 'account') {
        const limit = Math.min(envIntFrom(req.query['limit'], FEED_LIMIT_DEFAULT), FEED_LIMIT_MAX);
        const cursor = typeof req.query['cursor'] === 'string' ? req.query['cursor'] : null;
        if (cursor !== null && decodeCursor(cursor) === null) {
          return res.status(400).json(INVALID_REQUEST_BODY);
        }
        Object.assign(body, await deps.store.feed(groupKey, outcome.accountId, cursor, limit));
      }
      return res.status(200).json(body);
    }),
  );

  router.post(
    '/connect/groups/:groupKey/posts',
    signedIn,
    open,
    asyncRoute(async (req, res) => {
      const groupKey = req.params['groupKey'] ?? '';
      if (!isValidGroupKey(groupKey)) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = createPostRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);

      const caller = callerOf(res);
      if (!(await deps.store.isMember(caller.accountId, groupKey))) {
        return res.status(403).json(NOT_MEMBER);
      }
      const group = await deps.store.group(groupKey);
      if (group === null) return res.status(404).json(NOT_FOUND_BODY);
      if (!group.open) return res.status(409).json(GROUP_CLOSED);
      if ((await deps.topics.usable(parsed.data.topic, group.kind)) === null) {
        return res.status(400).json(BAD_TOPIC);
      }
      if (!caller.emailConfirmed) return res.status(403).json(EMAIL_FIRST);
      if (!(await deps.store.publicName(caller.accountId))) return res.status(409).json(NAME_FIRST);

      const result = await deps.store.create(
        caller.accountId,
        groupKey,
        parsed.data,
        envInt('CONNECT_POSTS_PER_DAY', 5),
      );
      if (result.kind === 'not-member') return res.status(403).json(NOT_MEMBER);
      if (result.kind === 'limit') return res.status(429).json(DAILY_LIMIT);
      return res.status(201).json(result.post);
    }),
  );

  router.patch(
    '/connect/posts/:postId',
    signedIn,
    open,
    asyncRoute(async (req, res) => {
      const postId = req.params['postId'] ?? '';
      if (!ACCOUNT_ID_PATTERN.test(postId)) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = editPostRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
      if (parsed.data.topic !== undefined) {
        const group = await deps.store.groupOfPost(callerOf(res).accountId, postId);
        if (group === null) return res.status(404).json(NOT_FOUND_BODY);
        if ((await deps.topics.usable(parsed.data.topic, group.kind)) === null) {
          return res.status(400).json(BAD_TOPIC);
        }
      }
      const result = await deps.store.edit(
        callerOf(res).accountId,
        postId,
        parsed.data,
        EDIT_WINDOW_MINUTES,
      );
      if (result.kind === 'not-found') return res.status(404).json(NOT_FOUND_BODY);
      if (result.kind === 'closed') return res.status(409).json(EDIT_CLOSED);
      return res.status(200).json(result.post);
    }),
  );

  // No `open` here: an author can always delete their own post, also when posting is off.
  router.delete(
    '/connect/posts/:postId',
    signedIn,
    asyncRoute(async (req, res) => {
      const postId = req.params['postId'] ?? '';
      if (!ACCOUNT_ID_PATTERN.test(postId)) return res.status(404).json(NOT_FOUND_BODY);
      const removed = await deps.store.remove(callerOf(res).accountId, postId);
      return removed ? res.status(204).end() : res.status(404).json(NOT_FOUND_BODY);
    }),
  );

  return router;
}

function envIntFrom(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
