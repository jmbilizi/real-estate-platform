import { z } from 'zod';
import { serviceCategoryIdSchema } from './profile';

/**
 * The consent wording the consumer sees before a send. The API stores the version, never a text
 * from the client. Change the text only with a new version. Keep the old version in this list.
 */
export const CONSENT_VERSION = '2026-12-v1';
export const CONSENT_WORDINGS: Readonly<Record<string, string>> = {
  [CONSENT_VERSION]:
    'Cribstop sends this brief, your name and your email address to the professional you chose. ' +
    'The professional can contact you about this job. Cribstop sends it to no other professional. ' +
    'Cribstop does not sell it.',
};

/** Postgres text cannot hold U+0000. */
const NO_NUL = (value: string): boolean => !value.includes('\u0000');
const text = (max: number) => z.string().trim().min(1).max(max).refine(NO_NUL);

/** One line of the brief: a label and the value the consumer kept. */
export const briefLineSchema = z.strictObject({ label: text(80), value: text(300) });
export type BriefLine = z.infer<typeof briefLineSchema>;

/**
 * One brief to one professional. The caller comes from the token, never from this body, and so
 * does the email. No field exists for price, photos, remarks or the listing agent.
 */
export const requestInputSchema = z.strictObject({
  professionalId: z.uuid(),
  category: serviceCategoryIdSchema,
  /** The home the brief is about, as a reference only. */
  homeId: z.uuid().optional(),
  contactName: text(80),
  address: text(200).optional(),
  /** Facts of the home that the consumer kept. */
  facts: z.array(briefLineSchema).max(20),
  /** The answers to the questions of the category. */
  answers: z.array(briefLineSchema).max(20),
  notes: z.string().trim().max(1000).refine(NO_NUL).optional(),
  consentVersion: z.string().max(40),
});
export type RequestInput = z.infer<typeof requestInputSchema>;

export const REQUEST_STATES = ['open', 'withdrawn'] as const;
export const requestStateSchema = z.enum(REQUEST_STATES);
export type RequestState = z.infer<typeof requestStateSchema>;

export const requestCreatedSchema = z.object({
  id: z.uuid(),
  state: requestStateSchema,
  createdAt: z.iso.datetime(),
});
export type RequestCreated = z.infer<typeof requestCreatedSchema>;
