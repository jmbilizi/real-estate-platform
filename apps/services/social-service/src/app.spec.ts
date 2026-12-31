import request from 'supertest';
import { createApp, type CreateAppOptions } from './app';
import type { Queryable } from './shared/db';

const KEY = 'k'.repeat(40);
const ERASE = '/internal/account/0190a000-0000-7000-8000-00000000000a/data';
const up: Queryable = { query: async () => ({ rows: [] }) };
const transactional = {
  ...up,
  connect: async () => ({ ...up, release: () => undefined }),
} as Queryable;
const down: Queryable = { query: () => Promise.reject(new Error('ECONNREFUSED')) };
const hung: Queryable = { query: () => new Promise(() => undefined) };
const appWith = (options: Partial<CreateAppOptions> = {}): ReturnType<typeof request> =>
  request(createApp({ pool: up, internalKey: () => KEY, ...options }));

describe('social-service app', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  it('GET /health answers 200 with no database', async () => {
    const response = await appWith({ pool: down }).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('GET /health/ready answers 200 when SELECT 1 passes', async () => {
    expect((await appWith().get('/health/ready')).status).toBe(200);
  });

  it.each([
    ['fails', down],
    ['hangs', hung],
  ])('GET /health/ready answers 503 when SELECT 1 %s', async (_case, pool) => {
    expect((await appWith({ pool, readyTimeoutMs: 20 }).get('/health/ready')).status).toBe(503);
  });

  it('gives a JSON 404 for an unknown route', async () => {
    const response = await appWith().get('/nope');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
  });

  it('gives 400, not 500, for malformed JSON', async () => {
    const response = await appWith()
      .post('/x')
      .set('Content-Type', 'application/json')
      .send('{"a":');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('invalid_request');
  });

  describe('DELETE /internal/account/:accountId/data', () => {
    it('answers 200 with zero counts, also on a repeat call', async () => {
      for (let i = 0; i < 2; i++) {
        const response = await appWith({ pool: transactional })
          .delete(ERASE)
          .set('X-Internal-Key', KEY);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ connect: 0 });
      }
    });

    it.each([undefined, '', 'wrong', `${KEY}x`])('answers 401 to the key %j', async (key) => {
      const call = appWith().delete(ERASE);
      expect((await (key === undefined ? call : call.set('X-Internal-Key', key))).status).toBe(401);
    });

    it.each([undefined, 'StrongBase64Password'])(
      'answers 401 when the configured key is %j',
      async (configured) => {
        const response = await appWith({ internalKey: () => configured })
          .delete(ERASE)
          .set('X-Internal-Key', configured ?? 'undefined');
        expect(response.status).toBe(401);
      },
    );

    it('answers 400 to an id that is not a UUID', async () => {
      const response = await appWith()
        .delete('/internal/account/1/data')
        .set('X-Internal-Key', KEY);
      expect(response.status).toBe(400);
    });
  });
});
