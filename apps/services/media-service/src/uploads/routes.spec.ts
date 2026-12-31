import request from 'supertest';
import { createApp, type CreateAppOptions } from '../app';
import type { IntrospectionClient, IntrospectionOutcome } from '../shared/account-introspection';
import { allPixels, stubStorage } from '../../tests/support/stub-storage';

const OWNER = '0190a000-0000-7000-8000-0000000000a1';
const FILE = '0190a000-0000-7000-8000-0000000000f1';
const limits = {
  maxBytes: 1000,
  linkTtlSeconds: 600,
  maxOpenUploads: 2,
  maxFiles: 5,
  maxPixels: allPixels(1000),
  purposes: ['homes_listing_photo'],
};
const BODY = { purpose: 'homes_listing_photo', contentType: 'image/jpeg', sizeBytes: 500 };

const as = (outcome: IntrospectionOutcome): IntrospectionClient => ({
  introspect: async () => outcome,
});
const signedIn = as({ kind: 'account', accountId: OWNER, roles: ['User'] });
const storage = stubStorage();
const checks = { enqueue: jest.fn(), idle: async () => undefined };

describe('upload routes', () => {
  const query = jest.fn();
  const appWith = (options: Partial<CreateAppOptions> = {}): ReturnType<typeof request> =>
    request(
      createApp({ pool: { query }, introspection: signedIn, storage, limits, checks, ...options }),
    );
  beforeEach(() => query.mockReset().mockResolvedValue({ rows: [{ id: FILE }] }));

  it('POST gives 401 for a signed-out caller and 503 when account-service is down', async () => {
    expect(
      (
        await appWith({ introspection: as({ kind: 'signed-out' }) })
          .post('/media/uploads')
          .send(BODY)
      ).status,
    ).toBe(401);
    expect(
      (
        await appWith({ introspection: as({ kind: 'unavailable' }) })
          .post('/media/uploads')
          .send(BODY)
      ).status,
    ).toBe(503);
  });

  it('POST gives 503 with no storage, and /health stays 200', async () => {
    const app = appWith({ storage: null });
    expect((await app.post('/media/uploads').send(BODY)).status).toBe(503);
    expect((await app.get('/health')).status).toBe(200);
  });

  it('POST gives one link that ends after 10 minutes and names the owner in the key', async () => {
    const response = await appWith().post('/media/uploads').send(BODY);
    expect(response.status).toBe(201);
    expect(response.body.method).toBe('PUT');
    expect(response.body.headers).toEqual({ 'Content-Type': 'image/jpeg' });
    expect(response.body.uploadUrl).toContain(`uploads/${OWNER}/${response.body.id}`);
    const seconds = (Date.parse(response.body.expiresAt) - Date.now()) / 1000;
    expect(seconds).toBeGreaterThan(590);
    expect(seconds).toBeLessThanOrEqual(600);
    expect(storage.uploadUrl).toHaveBeenCalledWith(expect.any(String), 'image/jpeg', 500, 600);
  });

  it.each([
    ['a type outside the list', { ...BODY, contentType: 'image/gif' }],
    ['a size over the limit', { ...BODY, sizeBytes: 1001 }],
    ['a purpose that is not allowed', { ...BODY, purpose: 'other_purpose' }],
    ['a size of zero', { ...BODY, sizeBytes: 0 }],
  ])('POST gives 400 for %s and writes nothing', async (_name, body) => {
    expect((await appWith().post('/media/uploads').send(body)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('POST gives 429 when the account is over a limit', async () => {
    query.mockResolvedValue({ rows: [] });
    const response = await appWith().post('/media/uploads').send(BODY);
    expect(response.status).toBe(429);
    expect(query.mock.calls[0][1].slice(-2)).toEqual([2, 5]);
  });

  it('GET reads only a file of the caller: another owner gets 404', async () => {
    query.mockResolvedValue({ rows: [] });
    expect((await appWith().get(`/media/files/${FILE}`)).status).toBe(404);
    expect(query.mock.calls[0][1]).toEqual([FILE, OWNER]);
    expect((await appWith().get('/media/files/not-a-uuid')).status).toBe(404);
  });

  it('GET answers the record and no storage key', async () => {
    query.mockResolvedValue({
      rows: [
        {
          id: FILE,
          owner_account_id: OWNER,
          purpose: 'homes_listing_photo',
          state: 'uploading',
          content_type: 'image/jpeg',
          size_bytes: '500',
          width: null,
          height: null,
          storage_key: 'uploads/x',
          rejection_reason: null,
          created_at: new Date(0),
          checked_at: null,
        },
      ],
    });
    const response = await appWith().get(`/media/files/${FILE}`);
    expect(response.status).toBe(200);
    expect(response.body.sizeBytes).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('uploads/x');
  });
});
