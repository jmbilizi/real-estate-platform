import { z } from 'zod';
import {
  licenseCheckedSchema,
  profileInputSchema,
  profileStateSchema,
  serviceCategoryIdSchema,
} from './profile';

export const DECISIONS = ['publish', 'request_changes', 'unpublish'] as const;

const reason = z.string().trim().min(1).max(1000);

/** A decision always carries a reason. */
export const decisionInputSchema = z.strictObject({
  decision: z.enum(DECISIONS),
  reason,
});
export type DecisionInput = z.infer<typeof decisionInputSchema>;

export const licenseCheckInputSchema = z.strictObject({
  checkedOn: z.iso.date(),
  /** The official register that staff used. */
  register: z.string().trim().min(1).max(120),
});
export type LicenseCheckInput = z.infer<typeof licenseCheckInputSchema>;

export const AUDIT_ACTIONS = [
  'published',
  'changes_requested',
  'unpublished',
  'license_checked',
] as const;

export const staffQueueItemSchema = z.object({
  id: z.uuid(),
  businessName: z.string(),
  categories: z.array(serviceCategoryIdSchema),
  servicePlaces: z.array(z.string()),
  submittedAt: z.iso.datetime(),
  waitingSeconds: z.number().int().nonnegative(),
});
export type StaffQueueItem = z.infer<typeof staffQueueItemSchema>;

export const staffQueueSchema = z.object({ items: z.array(staffQueueItemSchema) });

export const staffProfileSchema = z.object({
  id: z.uuid(),
  state: profileStateSchema,
  isPublic: z.boolean(),
  /** What the owner submitted. */
  profile: profileInputSchema,
  /** The last approved version, or null. */
  published: profileInputSchema.nullable(),
  submittedAt: z.iso.datetime().nullable(),
  staffReason: z.string().nullable(),
  licenseChecked: licenseCheckedSchema.nullable(),
  decisions: z.array(
    z.object({
      action: z.enum(AUDIT_ACTIONS),
      reason: z.string(),
      fromState: profileStateSchema,
      toState: profileStateSchema,
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type StaffProfile = z.infer<typeof staffProfileSchema>;
