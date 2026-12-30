import { z } from 'zod';

/** Up to 20 places for each account (#1084). */
export const MAX_JOINED_PLACES = 20;

/** The first name, then an optional last initial: `Jane D.` or `Jane`. */
export const PUBLIC_NAME_PATTERN = /^\p{L}[\p{L}'’-]{0,29}( \p{L}\.)?$/u;

export const publicNameSchema = z
  .string()
  .regex(PUBLIC_NAME_PATTERN, 'Use a first name and an optional last initial, such as "Jane D."');

export const joinPlaceRequestSchema = z
  .object({ publicName: publicNameSchema.optional() })
  .strict();
export type JoinPlaceRequest = z.infer<typeof joinPlaceRequestSchema>;

export const updateMemberRequestSchema = z.object({ publicName: publicNameSchema }).strict();
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>;

export const placeSchema = z.object({
  placeKey: z.string().describe('`state|city` or `state|city|neighborhood`, lower case.'),
  kind: z.enum(['city', 'neighborhood']),
  label: z.string(),
});
export type Place = z.infer<typeof placeSchema>;

export const memberResponseSchema = z.object({
  publicName: publicNameSchema.nullable(),
  suggestedPublicName: publicNameSchema
    .nullable()
    .describe('Built from the account name. Null when the account has no first name.'),
  places: z.array(placeSchema),
  placeLimit: z.number().int(),
});
export type MemberResponse = z.infer<typeof memberResponseSchema>;
