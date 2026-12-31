import { z } from 'zod';

/** A purpose is a name, not an enum, so a new pillar adds one without a schema change. */
export const purposeSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

/** `deleting` marks a file that the erasure queued for removal from storage. */
export const MEDIA_STATES = ['pending', 'uploaded', 'checked', 'rejected', 'deleting'] as const;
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
  createdAt: z.iso.datetime(),
  checkedAt: z.iso.datetime().nullable(),
});

/** The storage key is internal. No response carries it. */
export type MediaFile = z.infer<typeof mediaFileSchema>;
