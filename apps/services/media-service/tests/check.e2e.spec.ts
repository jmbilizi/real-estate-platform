import sharp from 'sharp';
import request from 'supertest';
import { S3Client } from '@aws-sdk/client-s3';
import { createApp } from '../src/app';
import { createCheckQueue } from '../src/checks/queue';
import { checkFile } from '../src/checks/check-file';
import { requeueStuck } from '../src/checks/check-file';
import { createPool } from '../src/shared/db';
import { createS3Storage, type Storage } from '../src/storage/storage';
import { type FakeS3, startFakeS3 } from './support/fake-s3';
import { allPixels } from './support/stub-storage';

/** Real Postgres (MEDIA_DB_*), an in-memory S3, the real AWS client and the real decoder. */
const OWNER = '0190a000-0000-7000-8000-0000000000c1';
const OTHER = '0190a000-0000-7000-8000-0000000000c2';
const KEY = 'k'.repeat(40);
const LIMITS = {
  maxBytes: 200_000,
  linkTtlSeconds: 600,
  maxOpenUploads: 20,
  maxFiles: 100,
  maxPixels: allPixels(4_000_000),
  purposes: ['homes_listing_photo'],
};

describe('upload, check and read', () => {
  const pool = createPool();
  let s3: FakeS3;
  let theStorage: Storage;
  let app: ReturnType<typeof request>;
  let idle: () => Promise<void>;
  // A check on its own queue, like a second replica.
  const runCheck = (id: string): Promise<void> => {
    const queue = createCheckQueue((fileId) =>
      checkFile(
        { pool, storage: theStorage, maxBytes: LIMITS.maxBytes, maxPixels: LIMITS.maxPixels },
        fileId,
      ),
    );
    queue.enqueue(id);
    return queue.idle();
  };
  const as = (id: string) => ({ Cookie: `acct=${id}` });

  beforeAll(async () => {
    s3 = await startFakeS3();
    const storage = createS3Storage(
      new S3Client({
        region: 'us-east-1',
        endpoint: s3.endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      }),
      'bucket',
    );
    theStorage = storage;
    const checks = createCheckQueue((id) =>
      checkFile({ pool, storage, maxBytes: LIMITS.maxBytes, maxPixels: LIMITS.maxPixels }, id),
    );
    idle = checks.idle;
    app = request(
      createApp({
        pool,
        storage,
        checks,
        limits: LIMITS,
        internalKey: () => KEY,
        introspection: {
          introspect: async ({ cookie }) => ({
            kind: 'account',
            accountId: cookie?.replace('acct=', '') ?? '',
            roles: [],
          }),
        },
      }),
    );
  });
  const clean = (): Promise<unknown> =>
    pool.query('DELETE FROM media.media_files WHERE owner_account_id = ANY($1)', [[OWNER, OTHER]]);
  beforeEach(async () => {
    s3.objects.clear();
    await clean();
  });
  afterAll(async () => {
    await clean();
    await pool.end();
    await s3.close();
  });

  /** Asks for a link, PUTs the bytes to it and says the upload is done. */
  async function upload(bytes: Buffer, contentType: string, declaredSize = bytes.length) {
    const link = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType, sizeBytes: declaredSize });
    expect(link.status).toBe(201);
    const put = await fetch(link.body.uploadUrl, { method: 'PUT', body: bytes });
    expect(put.status).toBe(200);
    expect((await app.post(`/media/files/${link.body.id}/complete`).set(as(OWNER))).status).toBe(
      202,
    );
    await idle();
    return (await app.get(`/media/files/${link.body.id}`).set(as(OWNER))).body;
  }

  it('makes a photo with GPS ready: three copies, no metadata, the upload deleted', async () => {
    const input = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: '#39c' },
    })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '38/1 53/1 23/1' } })
      .toBuffer();
    const file = await upload(input, 'image/jpeg');
    expect(file).toMatchObject({ state: 'ready', width: 1200, height: 800, rejectionReason: null });
    expect(file.checkedAt).not.toBeNull();

    const keys = [...s3.objects.keys()].filter((key) => key.includes(file.id));
    expect(keys.sort()).toEqual(
      ['large', 'medium', 'small'].map((name) => `ready/${OWNER}/${file.id}/${name}.webp`),
    );
    for (const key of keys)
      expect((await sharp(s3.objects.get(key)).metadata()).exif).toBeUndefined();

    const address = await app.get(`/media/${file.id}/small`);
    expect(address.status).toBe(302);
    expect(address.headers['location']).toContain(`ready/${OWNER}/${file.id}/small.webp`);
    const internal = await app.get(`/internal/media/${file.id}`).set('X-Internal-Key', KEY);
    expect(internal.body).toEqual({ id: file.id, ownerAccountId: OWNER, ready: true });
  });

  it('rejects a wrong type with a correct name, deletes it and says why', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    const file = await upload(png, 'image/jpeg');
    expect(file).toMatchObject({ state: 'rejected', rejectionReason: 'type_mismatch' });
    expect([...s3.objects.keys()].filter((key) => key.includes(file.id))).toEqual([]);
    expect((await app.get(`/media/${file.id}/small`)).status).toBe(404);
    const internal = await app.get(`/internal/media/${file.id}`).set('X-Internal-Key', KEY);
    expect(internal.body.ready).toBe(false);
  });

  it('rejects a file over the limit even if storage accepted it', async () => {
    // The link asks for 100 bytes. The object that arrives is larger than the service limit.
    const link = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType: 'image/png', sizeBytes: 100 });
    await fetch(link.body.uploadUrl, { method: 'PUT', body: Buffer.alloc(LIMITS.maxBytes + 1) });
    await app.post(`/media/files/${link.body.id}/complete`).set(as(OWNER));
    await idle();
    const file = (await app.get(`/media/files/${link.body.id}`).set(as(OWNER))).body;
    expect(file).toMatchObject({ state: 'rejected', rejectionReason: 'too_large' });
    expect(s3.objects.size).toBe(0);
  });

  it('rejects a file whose size differs from the declared size', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    const file = await upload(png, 'image/png', png.length + 5);
    expect(file).toMatchObject({ state: 'rejected', rejectionReason: 'size_mismatch' });
  });

  it('rejects an image over the pixel limit', async () => {
    const wide = await sharp({
      create: { width: 3000, height: 3000, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();
    expect(wide.length).toBeLessThan(LIMITS.maxBytes);
    const file = await upload(wide, 'image/png');
    expect(file).toMatchObject({ state: 'rejected', rejectionReason: 'too_many_pixels' });
  });

  it('answers 404 to another owner on read and on complete, and the file stays uploading', async () => {
    const link = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType: 'image/png', sizeBytes: 10 });
    const id = link.body.id;
    expect((await app.get(`/media/files/${id}`).set(as(OTHER))).status).toBe(404);
    expect((await app.post(`/media/files/${id}/complete`).set(as(OTHER))).status).toBe(404);
    expect((await app.get(`/media/files/${id}`).set(as(OWNER))).body.state).toBe('uploading');
    expect((await app.get(`/media/${id}/small`)).status).toBe(404);
  });

  it('rejects a file that was never uploaded', async () => {
    const link = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType: 'image/png', sizeBytes: 10 });
    await app.post(`/media/files/${link.body.id}/complete`).set(as(OWNER));
    await idle();
    expect((await app.get(`/media/files/${link.body.id}`).set(as(OWNER))).body).toMatchObject({
      state: 'rejected',
      rejectionReason: 'missing_upload',
    });
  });

  it('stores the size after rotation for a portrait phone photo', async () => {
    const input = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#555' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const file = await upload(input, 'image/jpeg');
    expect(file).toMatchObject({ state: 'ready', width: 200, height: 300 });
  });

  it('sets checking_since on complete and re-queues a row that waited more than 5 minutes', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    const link = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType: 'image/png', sizeBytes: png.length });
    await fetch(link.body.uploadUrl, { method: 'PUT', body: png });
    // A restart cut the check short: the row is `checking` and no queue holds it.
    await pool.query(
      "UPDATE media.media_files SET state = 'checking', checking_since = now() - interval '10 minutes' WHERE id = $1",
      [link.body.id],
    );
    const fresh = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType: 'image/png', sizeBytes: 5 });
    await app.post(`/media/files/${fresh.body.id}/complete`).set(as(OWNER));
    const { rows } = await pool.query(
      'SELECT checking_since FROM media.media_files WHERE id = $1',
      [fresh.body.id],
    );
    expect(rows[0].checking_since).not.toBeNull();
    await idle();

    const queued: string[] = [];
    await requeueStuck(pool, { enqueue: (id) => void queued.push(id), idle }, 300);
    expect(queued).toEqual([link.body.id]);
  });

  it('two checks of one file at once leave a ready row whose three copies exist', async () => {
    const input = await sharp({
      create: { width: 400, height: 300, channels: 3, background: '#a52' },
    })
      .jpeg()
      .toBuffer();
    const link = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType: 'image/jpeg', sizeBytes: input.length });
    await fetch(link.body.uploadUrl, { method: 'PUT', body: input });
    await pool.query("UPDATE media.media_files SET state = 'checking' WHERE id = $1", [
      link.body.id,
    ]);

    // Two replicas, two queues, one row.
    await Promise.all([runCheck(link.body.id), runCheck(link.body.id)]);

    const file = (await app.get(`/media/files/${link.body.id}`).set(as(OWNER))).body;
    expect(file.state).toBe('ready');
    for (const name of ['small', 'medium', 'large']) {
      expect(s3.objects.has(`ready/${OWNER}/${link.body.id}/${name}.webp`)).toBe(true);
    }
    const attempts = await pool.query(
      'SELECT check_attempts FROM media.media_files WHERE id = $1',
      [link.body.id],
    );
    expect(attempts.rows[0].check_attempts).toBe(1);
  });

  it('rejects a row that was claimed 3 times already as check_failed, without a decode', async () => {
    const link = await app
      .post('/media/uploads')
      .set(as(OWNER))
      .send({ purpose: 'homes_listing_photo', contentType: 'image/png', sizeBytes: 5 });
    await fetch(link.body.uploadUrl, { method: 'PUT', body: Buffer.from('12345') });
    await pool.query(
      `UPDATE media.media_files SET state = 'checking', check_attempts = 3,
         check_claimed_at = now() - interval '10 minutes' WHERE id = $1`,
      [link.body.id],
    );
    await runCheck(link.body.id);
    const file = (await app.get(`/media/files/${link.body.id}`).set(as(OWNER))).body;
    expect(file).toMatchObject({ state: 'rejected', rejectionReason: 'check_failed' });
    expect([...s3.objects.keys()].filter((key) => key.includes(link.body.id))).toEqual([]);
  });
});
