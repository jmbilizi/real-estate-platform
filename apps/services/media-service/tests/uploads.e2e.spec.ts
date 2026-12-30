import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';
import type { Storage } from '../src/storage/storage';

/** Real Postgres (MEDIA_DB_*), fake caller and storage. Proves the per-account limit in SQL. */
const OWNER = '0190a000-0000-7000-8000-0000000000e2';
const OTHER = '0190a000-0000-7000-8000-0000000000e3';
const BODY = { purpose: 'homes_listing_photo', contentType: 'image/png', sizeBytes: 10 };
const storage: Storage = {
  uploadUrl: async (key) => `https://storage.test/${key}`,
  downloadUrl: async () => '',
  size: async () => null,
};

describe('upload limits in the database', () => {
  const pool = createPool();
  const appFor = (accountId: string): ReturnType<typeof request> =>
    request(
      createApp({
        pool,
        storage,
        introspection: { introspect: async () => ({ kind: 'account', accountId, roles: [] }) },
        limits: {
          maxBytes: 100,
          linkTtlSeconds: 600,
          maxOpenUploads: 2,
          maxFiles: 3,
          purposes: ['homes_listing_photo'],
        },
      }),
    );
  const clean = (): Promise<unknown> =>
    pool.query('DELETE FROM media.media_files WHERE owner_account_id = ANY($1)', [[OWNER, OTHER]]);
  beforeAll(clean);
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  it('counts per account, and reads only the own file', async () => {
    const owner = appFor(OWNER);
    const first = await owner.post('/media/uploads').send(BODY);
    expect(first.status).toBe(201);
    expect((await owner.post('/media/uploads').send(BODY)).status).toBe(201);
    expect((await owner.post('/media/uploads').send(BODY)).status).toBe(429);
    expect((await appFor(OTHER).post('/media/uploads').send(BODY)).status).toBe(201);

    expect((await owner.get(`/media/files/${first.body.id}`)).body.state).toBe('uploading');
    expect((await appFor(OTHER).get(`/media/files/${first.body.id}`)).status).toBe(404);
  });
});
