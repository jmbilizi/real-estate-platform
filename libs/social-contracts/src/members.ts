import { z } from 'zod';
import { groupSchema } from './groups';

/** Up to 20 groups of any kind for each account (#1084). */
export const MAX_JOINED_GROUPS = 20;

/** The first name, then an optional last initial: `Jane D.` or `Jane`. */
export const PUBLIC_NAME_PATTERN = /^\p{L}[\p{L}'’-]{0,29}( \p{L}\.)?$/u;

export const publicNameSchema = z
  .string()
  .regex(PUBLIC_NAME_PATTERN, 'Use a first name and an optional last initial, such as "Jane D."');

export const joinGroupRequestSchema = z
  .object({ publicName: publicNameSchema.optional() })
  .strict();
export type JoinGroupRequest = z.infer<typeof joinGroupRequestSchema>;

export const updateMemberRequestSchema = z.object({ publicName: publicNameSchema }).strict();
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>;

export const memberResponseSchema = z.object({
  publicName: publicNameSchema.nullable(),
  suggestedPublicName: publicNameSchema
    .nullable()
    .describe('Built from the account name. Null when the account has no first name.'),
  groups: z.array(groupSchema),
  groupLimit: z.number().int(),
});
export type MemberResponse = z.infer<typeof memberResponseSchema>;
