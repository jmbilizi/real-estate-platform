import request from 'supertest';
import { createApp } from '../app';
import { stubStorage } from '../../tests/support/stub-storage';

const FILE = '0190a000-0000-7000-8000-0000000000f1';
const OWNER = '0190a000-0000-7000-8000-0000000000a1';
const KEY = 'k'.repeat(40);

describe('read routes', () => {
  const query = jest.fn();
  const storage = stubStorage();
  const app = (): ReturnType<typeof request> =>
    request(createApp({ pool: { query }, storage, internalKey: () => KEY }));
  beforeEach(() => query.mockReset());

  it('redirects a ready file to a short link to the copy, with no sign-in', async () => {
    query.mockResolvedValue({ rows: [{ owner_account_id: OWNER }] });
    const response = await app().get(`/media/${FILE}/medium`);
    expect(response.status).toBe(302);
    expect(response.headers['location']).toContain(`ready/${OWNER}/${FILE}/medium.webp`);
    expect(storage.downloadUrl).toHaveBeenCalledWith(`ready/${OWNER}/${FILE}/medium.webp`, 60);
    expect(query.mock.calls[0][0]).toContain("state = 'ready'");
  });

  it.each([[`/media/${FILE}/original`], [`/media/${FILE}/%2e%2e`], ['/media/not-a-uuid/small']])(
    'answers 404 for %s without a query',
    async (path) => {
      expect((await app().get(path)).status).toBe(404);
      expect(query).not.toHaveBeenCalled();
    },
  );

  it('answers 404 for a file that is not ready', async () => {
    query.mockResolvedValue({ rows: [] });
    expect((await app().get(`/media/${FILE}/small`)).status).toBe(404);
  });

  describe('GET /internal/media/:id', () => {
    it.each([undefined, 'wrong', 'StrongBase64Password'])(
      'answers 401 to the key %j',
      async (key) => {
        const call = app().get(`/internal/media/${FILE}`);
        expect((await (key === undefined ? call : call.set('X-Internal-Key', key))).status).toBe(
          401,
        );
      },
    );

    it.each([
      ['ready', true],
      ['checking', false],
    ])('says ready=%s=%s and the owner', async (state, ready) => {
      query.mockResolvedValue({ rows: [{ owner_account_id: OWNER, state }] });
      const response = await app().get(`/internal/media/${FILE}`).set('X-Internal-Key', KEY);
      expect(response.body).toEqual({ id: FILE, ownerAccountId: OWNER, ready });
    });

    it('answers 404 for an unknown file', async () => {
      query.mockResolvedValue({ rows: [] });
      expect((await app().get(`/internal/media/${FILE}`).set('X-Internal-Key', KEY)).status).toBe(
        404,
      );
    });
  });
});
