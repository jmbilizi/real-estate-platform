import request from 'supertest';
import type { Post } from '@social/contracts';
import { createApp } from '../app';
import type { IntrospectionOutcome } from '../shared/account-introspection';
import type { PostsStore } from './store';

const ACCOUNT = '0190a000-0000-7000-8000-00000000000a';
const POST_ID = '0190a000-0000-7000-8000-0000000000c1';
const KEY = encodeURIComponent('md|bethesda|woodmont');
const INPUT = { topic: 'local-notices', title: 'Road work', body: 'Paving on Elm St this week.' };
const POST: Post = {
  id: POST_ID,
  topic: 'local-notices',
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
    place: jest.fn().mockResolvedValue({ label: 'Woodmont, Bethesda', postCount: 3 }),
    feed: jest.fn().mockResolvedValue({ posts: [POST], nextCursor: 'next' }),
    isMember: jest.fn().mockResolvedValue(options.member ?? true),
    publicName: jest.fn().mockResolvedValue('name' in options ? options.name : 'Jane D.'),
    create: jest.fn().mockResolvedValue(options.create ?? { kind: 'created', post: POST }),
    edit: jest.fn().mockResolvedValue({ kind: 'edited', post: POST }),
    remove: jest.fn().mockResolvedValue(true),
  };
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    postsStore: store,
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
  return { store, app: request(app) };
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
    it('gives a signed-out caller the place name and the count only', async () => {
      const { app, store } = setup({ outcome: { kind: 'signed-out' } });
      const response = await app.get(`/connect/places/${KEY}/posts`);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        place: { label: 'Woodmont, Bethesda', postCount: 3 },
        postingOpen: true,
        posts: [],
        nextCursor: null,
      });
      expect(store.feed).not.toHaveBeenCalled();
    });

    it('gives a signed-in caller the posts, with no email or account id', async () => {
      const response = await setup().app.get(`/connect/places/${KEY}/posts?limit=5`);
      expect(response.body.posts).toHaveLength(1);
      expect(response.body.nextCursor).toBe('next');
      expect(JSON.stringify(response.body)).not.toMatch(/@|0190a000-0000-7000-8000-00000000000a/);
    });

    it('reports a closed setting', async () => {
      delete process.env['CONNECT_POSTING_ENABLED'];
      const response = await setup().app.get(`/connect/places/${KEY}/posts`);
      expect(response.body.postingOpen).toBe(false);
    });

    it.each(['garbage', Buffer.from(JSON.stringify(['x', 'y'])).toString('base64url')])(
      'answers 400 for the cursor %s',
      async (cursor) => {
        const { app, store } = setup();
        expect((await app.get(`/connect/places/${KEY}/posts?cursor=${cursor}`)).status).toBe(400);
        expect(store.feed).not.toHaveBeenCalled();
      },
    );

    it('lets a signed-in caller who has not joined the place read it', async () => {
      const { app } = setup({ member: false });
      expect((await app.get(`/connect/places/${KEY}/posts`)).body.posts).toHaveLength(1);
    });

    it('answers 503 when account-service does not answer', async () => {
      const { app } = setup({ outcome: { kind: 'unavailable' } });
      expect((await app.get(`/connect/places/${KEY}/posts`)).status).toBe(503);
    });
  });

  describe('POST', () => {
    it('creates a post', async () => {
      const { app, store } = setup();
      const response = await app.post(`/connect/places/${KEY}/posts`).send(INPUT);
      expect(response.status).toBe(201);
      expect(store.create).toHaveBeenCalledWith(ACCOUNT, 'md|bethesda|woodmont', INPUT, 5);
    });

    it('answers 403 posting_closed for every write when the setting is off', async () => {
      delete process.env['CONNECT_POSTING_ENABLED'];
      const { app } = setup();
      const responses = await Promise.all([
        app.post(`/connect/places/${KEY}/posts`).send(INPUT),
        app.patch(`/connect/posts/${POST_ID}`).send({ title: 'x' }),
        app.delete(`/connect/posts/${POST_ID}`),
      ]);
      for (const response of responses) {
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('posting_closed');
      }
    });

    it.each([
      [{ ...INPUT, topic: 'politics' }],
      [{ ...INPUT, title: 'x'.repeat(121) }],
      [{ ...INPUT, body: 'x'.repeat(2001) }],
      [{ ...INPUT, title: '   ' }],
      [{ ...INPUT, extra: 1 }],
    ])('answers 400 for %j', async (body) => {
      expect((await setup().app.post(`/connect/places/${KEY}/posts`).send(body)).status).toBe(400);
    });

    it('answers 403 without a membership or a confirmed email', async () => {
      expect(
        (await setup({ member: false }).app.post(`/connect/places/${KEY}/posts`).send(INPUT))
          .status,
      ).toBe(403);
      const unconfirmed = setup({
        outcome: { kind: 'account', accountId: ACCOUNT, roles: [], emailConfirmed: false },
      });
      expect((await unconfirmed.app.post(`/connect/places/${KEY}/posts`).send(INPUT)).status).toBe(
        403,
      );
    });

    it.each([null, undefined])('answers 409 when the public name is %s', async (name) => {
      const response = await setup({ name }).app.post(`/connect/places/${KEY}/posts`).send(INPUT);
      expect(response.status).toBe(409);
    });

    it('answers 429 at the daily limit', async () => {
      const { app } = setup({ create: { kind: 'limit' } });
      expect((await app.post(`/connect/places/${KEY}/posts`).send(INPUT)).status).toBe(429);
    });

    it('answers 401 when signed out', async () => {
      const { app } = setup({ outcome: { kind: 'signed-out' } });
      expect((await app.post(`/connect/places/${KEY}/posts`).send(INPUT)).status).toBe(401);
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
