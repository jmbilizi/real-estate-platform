import request from 'supertest';
import type { Reply } from '@social/contracts';
import { createApp } from '../app';
import type { PostsStore } from '../posts/store';
import type { IntrospectionOutcome } from '../shared/account-introspection';
import type { RepliesStore } from './store';

const ACCOUNT = '0190a000-0000-7000-8000-00000000000a';
const POST_ID = '0190a000-0000-7000-8000-0000000000c1';
const REPLY_ID = '0190a000-0000-7000-8000-0000000000e1';
const REPLY: Reply = {
  id: REPLY_ID,
  postId: POST_ID,
  body: 'Thanks.',
  authorName: 'Jane D.',
  createdAt: '2026-12-30T10:00:00.000000Z',
  editedAt: null,
  mine: true,
  review: null,
};

function setup(
  options: {
    outcome?: IntrospectionOutcome;
    post?: { groupKey: string; open: boolean; groupOpen: boolean } | null;
    member?: boolean;
    name?: string | null;
    create?: Awaited<ReturnType<RepliesStore['create']>>;
  } = {},
): { store: jest.Mocked<RepliesStore>; app: ReturnType<typeof request> } {
  const store: jest.Mocked<RepliesStore> = {
    post: jest
      .fn()
      .mockResolvedValue(
        'post' in options ? options.post : { groupKey: 'md|x', open: true, groupOpen: true },
      ),
    list: jest.fn().mockResolvedValue({ replies: [REPLY], nextCursor: null }),
    create: jest.fn().mockResolvedValue(options.create ?? { kind: 'created', reply: REPLY }),
    edit: jest.fn().mockResolvedValue({ kind: 'edited', reply: REPLY }),
    remove: jest.fn().mockResolvedValue(true),
  };
  const posts = {
    isMember: jest.fn().mockResolvedValue(options.member ?? true),
    publicName: jest.fn().mockResolvedValue('name' in options ? options.name : 'Jane D.'),
  } as unknown as PostsStore;
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    repliesStore: store,
    postsStore: posts,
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

describe('replies routes', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    process.env['CONNECT_POSTING_ENABLED'] = 'true';
  });
  afterEach(() => {
    delete process.env['CONNECT_POSTING_ENABLED'];
    jest.restoreAllMocks();
  });

  it('lists replies for a signed-in caller only', async () => {
    const response = await setup().app.get(`/connect/posts/${POST_ID}/replies`);
    expect(response.body.replies).toHaveLength(1);
    const out = setup({ outcome: { kind: 'signed-out' } });
    expect((await out.app.get(`/connect/posts/${POST_ID}/replies`)).status).toBe(401);
  });

  it('answers 404 for an unknown post and 400 for a bad cursor', async () => {
    expect((await setup({ post: null }).app.get(`/connect/posts/${POST_ID}/replies`)).status).toBe(
      404,
    );
    expect((await setup().app.get(`/connect/posts/${POST_ID}/replies?cursor=bad`)).status).toBe(
      400,
    );
  });

  it('creates a reply', async () => {
    const { app, store } = setup();
    const response = await app.post(`/connect/posts/${POST_ID}/replies`).send({ body: 'Thanks.' });
    expect(response.status).toBe(201);
    expect(store.create).toHaveBeenCalledWith(ACCOUNT, POST_ID, 'Thanks.', 30);
  });

  it('follows the switch of posts for a create and an edit', async () => {
    delete process.env['CONNECT_POSTING_ENABLED'];
    const { app } = setup();
    const responses = await Promise.all([
      app.post(`/connect/posts/${POST_ID}/replies`).send({ body: 'x' }),
      app.patch(`/connect/replies/${REPLY_ID}`).send({ body: 'x' }),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('posting_closed');
    }
  });

  it('lets the author delete a reply when posting is off', async () => {
    delete process.env['CONNECT_POSTING_ENABLED'];
    const { app, store } = setup();
    expect((await app.delete(`/connect/replies/${REPLY_ID}`)).status).toBe(204);
    expect(store.remove).toHaveBeenCalledWith(ACCOUNT, REPLY_ID);
  });

  it.each([{ body: '' }, { body: 'x'.repeat(1001) }, { body: 'x', extra: 1 }])(
    'answers 400 for %j',
    async (body) => {
      const response = await setup().app.post(`/connect/posts/${POST_ID}/replies`).send(body);
      expect(response.status).toBe(400);
    },
  );

  it('answers 404 for a removed post, 403 without a membership, 409 without a name', async () => {
    const send = { body: 'x' };
    const removed = setup({ post: { groupKey: 'md|x', open: false, groupOpen: true } });
    expect((await removed.app.post(`/connect/posts/${POST_ID}/replies`).send(send)).status).toBe(
      404,
    );
    const stranger = setup({ member: false });
    expect((await stranger.app.post(`/connect/posts/${POST_ID}/replies`).send(send)).status).toBe(
      403,
    );
    const nameless = setup({ name: null });
    expect((await nameless.app.post(`/connect/posts/${POST_ID}/replies`).send(send)).status).toBe(
      409,
    );
  });

  it('answers 409 for a reply in a closed group', async () => {
    const closed = setup({ post: { groupKey: 'md|x', open: true, groupOpen: false } });
    const response = await closed.app.post(`/connect/posts/${POST_ID}/replies`).send({ body: 'x' });
    expect(response.status).toBe(409);
    expect(closed.store.create).not.toHaveBeenCalled();
  });

  it('answers 403 when the account left or was erased while the reply was written', async () => {
    const { app } = setup({ create: { kind: 'not-member' } });
    expect((await app.post(`/connect/posts/${POST_ID}/replies`).send({ body: 'x' })).status).toBe(
      403,
    );
  });

  it('answers 429 at the daily limit', async () => {
    const { app } = setup({ create: { kind: 'limit' } });
    expect((await app.post(`/connect/posts/${POST_ID}/replies`).send({ body: 'x' })).status).toBe(
      429,
    );
  });

  it('edits and deletes a reply, and maps the closed window and a stranger', async () => {
    const { app, store } = setup();
    expect((await app.patch(`/connect/replies/${REPLY_ID}`).send({ body: 'New' })).status).toBe(
      200,
    );
    expect(store.edit).toHaveBeenCalledWith(ACCOUNT, REPLY_ID, 'New', 15);
    expect((await app.delete(`/connect/replies/${REPLY_ID}`)).status).toBe(204);
    store.edit.mockResolvedValueOnce({ kind: 'closed' });
    expect((await app.patch(`/connect/replies/${REPLY_ID}`).send({ body: 'New' })).status).toBe(
      409,
    );
    store.remove.mockResolvedValueOnce(false);
    expect((await app.delete(`/connect/replies/${REPLY_ID}`)).status).toBe(404);
    expect((await app.delete('/connect/replies/nope')).status).toBe(404);
  });
});
