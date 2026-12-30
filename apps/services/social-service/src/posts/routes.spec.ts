import request from 'supertest';
import type { GroupKind, Post } from '@social/contracts';
import { createApp } from '../app';
import type { IntrospectionOutcome } from '../shared/account-introspection';
import type { TopicsStore } from '../topics/store';
import type { PostsStore } from './store';

const ACCOUNT = '0190a000-0000-7000-8000-00000000000a';
const POST_ID = '0190a000-0000-7000-8000-0000000000c1';
const KEY = encodeURIComponent('md|bethesda|woodmont');
const INPUT = { topic: 'local-notices', title: 'Road work', body: 'Paving on Elm St this week.' };
const KEY_RAW = 'md|bethesda|woodmont';
const GROUP = {
  groupKey: KEY_RAW,
  kind: 'neighborhood' as const,
  name: 'Woodmont, Bethesda',
  open: true,
  postCount: 3,
};
const POST: Post = {
  id: POST_ID,
  topic: { slug: 'local-notices', name: 'Local notices' },
  title: 'Road work',
  body: 'Paving on Elm St this week.',
  authorName: 'Jane D.',
  createdAt: '2026-12-30T10:00:00.000000Z',
  editedAt: null,
  lastActivityAt: '2026-12-30T10:00:00.000000Z',
  mine: true,
  replyCount: 0,
  review: null,
  removed: false,
};

function setup(
  options: {
    outcome?: IntrospectionOutcome;
    member?: boolean;
    name?: string | null | undefined;
    create?: Awaited<ReturnType<PostsStore['create']>>;
  } = {},
) {
  const store: jest.Mocked<PostsStore> = {
    group: jest.fn().mockResolvedValue(GROUP),
    groupOfPost: jest
      .fn()
      .mockResolvedValue({ groupKey: KEY_RAW, kind: 'neighborhood', open: true }),
    feed: jest.fn().mockResolvedValue({ posts: [POST], nextCursor: 'next' }),
    isMember: jest.fn().mockResolvedValue(options.member ?? true),
    publicName: jest.fn().mockResolvedValue('name' in options ? options.name : 'Jane D.'),
    create: jest.fn().mockResolvedValue(options.create ?? { kind: 'created', post: POST }),
    edit: jest.fn().mockResolvedValue({ kind: 'edited', post: POST }),
    remove: jest.fn().mockResolvedValue(true),
  };
  const topics: jest.Mocked<TopicsStore> = {
    list: jest.fn().mockResolvedValue([]),
    usable: jest.fn(async (slug: string, _kind: GroupKind) =>
      slug === 'politics' ? null : { slug, name: 'A topic' },
    ),
  };
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    postsStore: store,
    topicsStore: topics,
    places: { lookup: async () => ({ kind: 'unknown' }) },
    introspection: {
      introspect: async () =>
        options.outcome ?? {
          kind: 'account',
          accountId: ACCOUNT,
          roles: ['User'],
          emailConfirmed: true,
        },
    },
  });
  return { store, topics, app: request(app) };
}

describe('posts routes', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
  });
  afterEach(() => {
    delete process.env['CONNECT_POSTING_ENABLED'];
    jest.restoreAllMocks();
  });

  describe('GET feed', () => {
    it('gives a signed-out caller the group name and the count only', async () => {
      const { app, store } = setup({ outcome: { kind: 'signed-out' } });
      const response = await app.get(`/connect/groups/${KEY}/posts`);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        group: GROUP,
        postingOpen: true,
        posts: [],
        nextCursor: null,
      });
      expect(store.feed).not.toHaveBeenCalled();
    });

    it('gives a signed-in caller the posts, with no email or account id', async () => {
      const response = await setup().app.get(`/connect/groups/${KEY}/posts?limit=5`);
      expect(response.body.posts).toHaveLength(1);
      expect(response.body.nextCursor).toBe('next');
      expect(JSON.stringify(response.body)).not.toMatch(/@|0190a000-0000-7000-8000-00000000000a/);
    });

    it('reports a closed setting', async () => {
      delete process.env['CONNECT_POSTING_ENABLED'];
      const response = await setup().app.get(`/connect/groups/${KEY}/posts`);
      expect(response.body.postingOpen).toBe(false);
    });

    it.each(['garbage', Buffer.from(JSON.stringify(['x', 'y'])).toString('base64url')])(
      'answers 400 for the cursor %s',
      async (cursor) => {
        const { app, store } = setup();
        expect((await app.get(`/connect/groups/${KEY}/posts?cursor=${cursor}`)).status).toBe(400);
        expect(store.feed).not.toHaveBeenCalled();
      },
    );

    it('lets a signed-in caller who has not joined the group read it', async () => {
      const { app } = setup({ member: false });
      expect((await app.get(`/connect/groups/${KEY}/posts`)).body.posts).toHaveLength(1);
    });

    it('answers 503 when account-service does not answer', async () => {
      const { app } = setup({ outcome: { kind: 'unavailable' } });
      expect((await app.get(`/connect/groups/${KEY}/posts`)).status).toBe(503);
    });
  });

  describe('POST', () => {
    it('creates a post', async () => {
      const { app, store } = setup();
      const response = await app.post(`/connect/groups/${KEY}/posts`).send(INPUT);
      expect(response.status).toBe(201);
      expect(store.create).toHaveBeenCalledWith(ACCOUNT, 'md|bethesda|woodmont', INPUT, 5);
    });

    it('answers 403 when the account left or was erased while the post was written', async () => {
      const { app } = setup({ create: { kind: 'not-member' } });
      const response = await app.post(`/connect/groups/${KEY}/posts`).send(INPUT);
      expect(response.status).toBe(403);
    });

    it('answers 403 posting_closed for a create and an edit when the setting is off', async () => {
      delete process.env['CONNECT_POSTING_ENABLED'];
      const { app } = setup();
      const responses = await Promise.all([
        app.post(`/connect/groups/${KEY}/posts`).send(INPUT),
        app.patch(`/connect/posts/${POST_ID}`).send({ title: 'x' }),
      ]);
      for (const response of responses) {
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('posting_closed');
      }
    });

    it('lets the author delete a post when the setting is off', async () => {
      delete process.env['CONNECT_POSTING_ENABLED'];
      const { app, store } = setup();
      expect((await app.delete(`/connect/posts/${POST_ID}`)).status).toBe(204);
      expect(store.remove).toHaveBeenCalledWith(ACCOUNT, POST_ID);
    });

    it('answers 404 to a topic edit of a post the caller did not write', async () => {
      const { app, store } = setup();
      store.groupOfPost.mockResolvedValue(null);
      const response = await app.patch(`/connect/posts/${POST_ID}`).send({ topic: 'politics' });
      expect(response.status).toBe(404);
      expect(store.groupOfPost).toHaveBeenCalledWith(ACCOUNT, POST_ID);
    });

    it.each([
      [{ ...INPUT, topic: 'politics' }],
      [{ ...INPUT, title: 'x'.repeat(121) }],
      [{ ...INPUT, body: 'x'.repeat(2001) }],
      [{ ...INPUT, title: '   ' }],
      [{ ...INPUT, extra: 1 }],
    ])('answers 400 for %j', async (body) => {
      expect((await setup().app.post(`/connect/groups/${KEY}/posts`).send(body)).status).toBe(400);
    });

    it('answers 409 in a closed group and 400 for a topic the group does not use', async () => {
      const closed = setup();
      closed.store.group.mockResolvedValue({ ...GROUP, open: false });
      expect((await closed.app.post(`/connect/groups/${KEY}/posts`).send(INPUT)).status).toBe(409);
      expect(closed.store.create).not.toHaveBeenCalled();
      const topic = setup();
      topic.topics.usable.mockResolvedValue(null);
      expect((await topic.app.post(`/connect/groups/${KEY}/posts`).send(INPUT)).status).toBe(400);
      expect(topic.topics.usable).toHaveBeenCalledWith('local-notices', 'neighborhood');
    });

    it('answers 403 without a membership or a confirmed email', async () => {
      expect(
        (await setup({ member: false }).app.post(`/connect/groups/${KEY}/posts`).send(INPUT))
          .status,
      ).toBe(403);
      const unconfirmed = setup({
        outcome: { kind: 'account', accountId: ACCOUNT, roles: [], emailConfirmed: false },
      });
      expect((await unconfirmed.app.post(`/connect/groups/${KEY}/posts`).send(INPUT)).status).toBe(
        403,
      );
    });

    it.each([null, undefined])('answers 409 when the public name is %s', async (name) => {
      const response = await setup({ name }).app.post(`/connect/groups/${KEY}/posts`).send(INPUT);
      expect(response.status).toBe(409);
    });

    it('answers 429 at the daily limit', async () => {
      const { app } = setup({ create: { kind: 'limit' } });
      expect((await app.post(`/connect/groups/${KEY}/posts`).send(INPUT)).status).toBe(429);
    });

    it('answers 401 when signed out', async () => {
      const { app } = setup({ outcome: { kind: 'signed-out' } });
      expect((await app.post(`/connect/groups/${KEY}/posts`).send(INPUT)).status).toBe(401);
    });
  });

  describe('PATCH and DELETE', () => {
    it('edits and deletes a post of the caller', async () => {
      const { app, store } = setup();
      expect((await app.patch(`/connect/posts/${POST_ID}`).send({ title: 'New' })).status).toBe(
        200,
      );
      expect(store.edit).toHaveBeenCalledWith(ACCOUNT, POST_ID, { title: 'New' }, 15);
      expect((await app.delete(`/connect/posts/${POST_ID}`)).status).toBe(204);
    });

    it('answers 409 when the edit window is over and 404 for another author', async () => {
      const { app, store } = setup();
      store.edit.mockResolvedValueOnce({ kind: 'closed' });
      expect((await app.patch(`/connect/posts/${POST_ID}`).send({ title: 'New' })).status).toBe(
        409,
      );
      store.edit.mockResolvedValueOnce({ kind: 'not-found' });
      expect((await app.patch(`/connect/posts/${POST_ID}`).send({ title: 'New' })).status).toBe(
        404,
      );
      store.remove.mockResolvedValueOnce(false);
      expect((await app.delete(`/connect/posts/${POST_ID}`)).status).toBe(404);
    });

    it('answers 400 for an empty edit and 404 for an id that is not a UUID', async () => {
      const { app } = setup();
      expect((await app.patch(`/connect/posts/${POST_ID}`).send({})).status).toBe(400);
      expect((await app.delete('/connect/posts/nope')).status).toBe(404);
    });
  });
});
