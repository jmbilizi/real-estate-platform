import { z } from 'zod';

export const CREDENTIAL_KINDS = ['licence', 'insurance', 'certification'] as const;
export const credentialKindSchema = z.enum(CREDENTIAL_KINDS);
export type CredentialKind = z.infer<typeof credentialKindSchema>;

export const CREDENTIAL_CHECK_RESULTS = ['valid', 'invalid'] as const;
export const credentialCheckResultSchema = z.enum(CREDENTIAL_CHECK_RESULTS);
export type CredentialCheckResult = z.infer<typeof credentialCheckResultSchema>;

/** The most credentials one provider holds. */
export const CREDENTIALS_MAX = 50;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\u0000'));

/** The fields the owner can change. The kind and the category stay as created. */
const credentialFields = {
  type: text(80),
  number: text(80),
  state: text(40).optional(),
  expiresOn: z.iso.date().optional(),
};

export const credentialChangeSchema = z.strictObject(credentialFields);
export type CredentialChange = z.infer<typeof credentialChangeSchema>;

export const credentialInputSchema = z.strictObject({
  categoryId: z.uuid(),
  kind: credentialKindSchema,
  ...credentialFields,
});
export type CredentialInput = z.infer<typeof credentialInputSchema>;

export const ownerCredentialSchema = z.object({
  id: z.uuid(),
  categoryId: z.uuid(),
  kind: credentialKindSchema,
  type: z.string(),
  number: z.string(),
  state: z.string().nullable(),
  expiresOn: z.iso.date().nullable(),
  checkResult: credentialCheckResultSchema.nullable(),
  checkedAt: z.iso.datetime().nullable(),
  checkRegister: z.string().nullable(),
  /** The version of the credential in milliseconds. Staff send it back with a check. */
  updatedAt: z.iso.datetime(),
});
export type OwnerCredential = z.infer<typeof ownerCredentialSchema>;

export const ownerCredentialListSchema = z.object({ credentials: z.array(ownerCredentialSchema) });
