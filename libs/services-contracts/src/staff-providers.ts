import { z } from 'zod';
import { credentialCheckResultSchema, ownerCredentialSchema } from './credentials';
import { ownerProviderSchema } from './providers';

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\u0000'));

/**
 * The version of the provider that staff read: its `updatedAt`. A stale version gives 409 and
 * changes nothing.
 */
const version = z.iso.datetime();

export const approveBodySchema = z.strictObject({ updatedAt: version });

/** A reject and an unpublish carry a reason. The owner reads it. */
export const decisionReasonSchema = z.strictObject({ updatedAt: version, reason: text(500) });

/** The result of a staff check, with the official register that staff used. */
export const credentialCheckBodySchema = z.strictObject({
  /** The `updatedAt` of the credential that staff read. */
  updatedAt: version,
  result: credentialCheckResultSchema,
  register: text(120),
});

export const staffQueueItemSchema = z.object({
  id: z.uuid(),
  businessName: z.string(),
  categories: z.array(z.string()),
  submittedAt: z.iso.datetime(),
  waitingSeconds: z.number().int().min(0),
});

export const staffQueueSchema = z.object({ providers: z.array(staffQueueItemSchema) });

/** What staff review: the working copy and its credentials, numbers included. */
export const staffProviderSchema = ownerProviderSchema.extend({
  accountId: z.uuid(),
  credentials: z.array(ownerCredentialSchema),
});
export type StaffProvider = z.infer<typeof staffProviderSchema>;

export const STAFF_DECISIONS = ['approve', 'reject', 'unpublish'] as const;
export type StaffDecision = (typeof STAFF_DECISIONS)[number];
