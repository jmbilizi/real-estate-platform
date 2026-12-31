import { type FakeS3, startFakeS3 } from '../../tests/support/fake-s3';
import { createS3Client, createS3Storage, storageFromEnv } from './storage';

describe('storage', () => {
  let s3: FakeS3;
  beforeAll(async () => {
    s3 = await startFakeS3();
  });
  afterAll(() => s3.close());

  const storage = (): ReturnType<typeof createS3Storage> =>
    createS3Storage(
      createS3Client({
        region: 'us-east-1',
        endpoint: s3.endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      }),
      'bucket',
    );

  it.each([
    {},
    { MEDIA_STORAGE_BUCKET: 'b' },
    { MEDIA_STORAGE_BUCKET: 'b', MEDIA_STORAGE_ACCESS_KEY_ID: 'a' },
  ])('is null when the configuration is not complete: %j', (env) => {
    expect(storageFromEnv(env)).toBeNull();
  });

  it('is set when bucket and credentials exist', () => {
    const env = {
      MEDIA_STORAGE_BUCKET: 'b',
      MEDIA_STORAGE_ACCESS_KEY_ID: 'a',
      MEDIA_STORAGE_SECRET_ACCESS_KEY: 's',
    };
    expect(storageFromEnv(env)).not.toBeNull();
  });

  it('signs an upload link for the endpoint with the lifetime and the exact length', async () => {
    const url = new URL(await storage().uploadUrl('uploads/a/b', 'image/png', 99, 600));
    expect(url.origin).toBe(s3.endpoint);
    expect(url.pathname).toBe('/bucket/uploads/a/b');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    const signed = (url.searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
    expect(signed).toEqual(expect.arrayContaining(['content-length', 'content-type']));
    // No checksum of an empty body: S3 would reject the real upload.
    expect([...url.searchParams.keys()].filter((key) => /checksum/i.test(key))).toEqual([]);
  });

  it('reads the size of a stored object and answers null for a missing key', async () => {
    s3.objects.set('uploads/a/c', Buffer.alloc(7));
    expect(await storage().size('uploads/a/c')).toBe(7);
    expect(await storage().size('uploads/a/none')).toBeNull();
  });
});
