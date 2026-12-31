import { z } from 'zod';

/** A purpose is a name, not an enum, so a new pillar adds one without a schema change. */
export const purposeSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

/**
 * `uploading` waits for the browser, `checking` for the service, `ready` is served. `deleting`
 * marks a file that an erasure or a clean-up queued for removal from storage.
 */
export const MEDIA_STATES = ['uploading', 'checking', 'ready', 'rejected', 'deleting'] as const;
export const mediaStateSchema = z.enum(MEDIA_STATES);

export const mediaFileSchema = z.object({
  id: z.uuid(),
  ownerAccountId: z.uuid(),
  purpose: purposeSchema,
  state: mediaStateSchema,
  contentType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  /** Set when the state is `rejected`. */
  rejectionReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  checkedAt: z.iso.datetime().nullable(),
});

/** The storage key is internal. No response carries it. */
export type MediaFile = z.infer<typeof mediaFileSchema>;

/** The types that the service accepts. The check reads the real type again. */
export const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const createUploadRequestSchema = z.object({
  purpose: purposeSchema,
  contentType: z.enum(ALLOWED_CONTENT_TYPES),
  sizeBytes: z.number().int().positive(),
});
export type CreateUploadRequest = z.infer<typeof createUploadRequestSchema>;

/** One link, one file. The browser sends `headers` with the PUT. */
export const uploadLinkSchema = z.object({
  id: z.uuid(),
  uploadUrl: z.string(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type UploadLink = z.infer<typeof uploadLinkSchema>;

/** The answer of `GET /internal/media/:id` to another service. */
export const internalMediaSchema = z.object({
  id: z.uuid(),
  ownerAccountId: z.uuid(),
  ready: z.boolean(),
});
export type InternalMedia = z.infer<typeof internalMediaSchema>;
