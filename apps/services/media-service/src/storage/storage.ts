import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** What the routes need from object storage. The S3 API only, so the provider is configuration. */
export interface Storage {
  /** A link for one PUT. The browser must send `contentType` and exactly `contentLength` bytes. */
  uploadUrl(
    key: string,
    contentType: string,
    contentLength: number,
    ttlSeconds: number,
  ): Promise<string>;
  /** A short link to read one object. */
  downloadUrl(key: string, ttlSeconds: number): Promise<string>;
  /** The size of a stored object, or null if the key does not exist. */
  size(key: string): Promise<number | null>;
  /** The whole object. The caller checks `size` first, so the read stays bounded. */
  get(key: string): Promise<Buffer>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Idempotent: a missing key is not an error. */
  delete(key: string): Promise<void>;
}

/**
 * Reads `MEDIA_STORAGE_*`. Returns null when no storage is configured, so the service starts and answers
 * 503 on upload routes. The repo holds no credential, bucket or account.
 */
export function storageFromEnv(env: NodeJS.ProcessEnv = process.env): Storage | null {
  const bucket = env['MEDIA_STORAGE_BUCKET'];
  const accessKeyId = env['MEDIA_STORAGE_ACCESS_KEY_ID'];
  const secretAccessKey = env['MEDIA_STORAGE_SECRET_ACCESS_KEY'];
  if (!bucket || !accessKeyId || !secretAccessKey) return null;
  const client = createS3Client({
    region: env['MEDIA_STORAGE_REGION'] ?? 'us-east-1',
    endpoint: env['MEDIA_STORAGE_ENDPOINT'] || undefined,
    forcePathStyle: env['MEDIA_STORAGE_FORCE_PATH_STYLE'] === 'true',
    credentials: { accessKeyId, secretAccessKey },
  });
  return createS3Storage(client, bucket);
}

/**
 * The SDK adds a CRC32 of the empty body to a presigned PUT by default. S3 then rejects the real
 * upload. `WHEN_REQUIRED` leaves the checksum out, and it also suits S3-compatible providers.
 */
export function createS3Client(config: S3ClientConfig): S3Client {
  return new S3Client({
    ...config,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

// The SDK signs `content-type` only if it is listed. With both signed, S3 refuses a PUT that
// changes the type or the length.
const SIGNED_HEADERS = new Set(['content-type', 'content-length']);

export function createS3Storage(client: S3Client, bucket: string): Storage {
  return {
    uploadUrl: (key, contentType, contentLength, ttlSeconds) =>
      getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: contentLength,
        }),
        { expiresIn: ttlSeconds, signableHeaders: SIGNED_HEADERS },
      ),
    downloadUrl: (key, ttlSeconds) =>
      getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: ttlSeconds,
      }),
    async get(key) {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from((await object.Body?.transformToByteArray()) ?? []);
    },
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async size(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return head.ContentLength ?? null;
      } catch (error) {
        if ((error as { name?: string }).name === 'NotFound') return null;
        throw error;
      }
    },
  };
}
