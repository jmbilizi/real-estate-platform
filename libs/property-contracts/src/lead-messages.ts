import { z } from 'zod';
import { idSchema } from './common';

/**
 * Messages on a request (#1091). The buyer and the agent with the open assignment write. Staff
 * read. A text is personal data on a brokerage record: it never goes into a log, an event or a URL.
 */

export const LEAD_MESSAGE_MAX_LENGTH = 2000;
export const LEAD_MESSAGE_SENDERS = ['buyer', 'agent'] as const;
export const leadMessageSenderSchema = z.enum(LEAD_MESSAGE_SENDERS);
export type LeadMessageSender = z.infer<typeof leadMessageSenderSchema>;

export const leadMessageSchema = z.object({
  id: idSchema,
  sender: leadMessageSenderSchema,
  body: z.string(),
  sentAt: z.iso.datetime(),
});
export type LeadMessage = z.infer<typeof leadMessageSchema>;

/** The body is the only field. The sender comes from the credential. */
export const leadMessageRequestSchema = z.strictObject({
  body: z
    .string()
    .max(LEAD_MESSAGE_MAX_LENGTH)
    .refine((value) => value.trim() !== ''),
});
export type LeadMessageRequest = z.infer<typeof leadMessageRequestSchema>;

/**
 * - `open`: the caller can write.
 * - `ended`: the buyer ended the talk.
 * - `read_only`: the lead is not in a status that takes messages.
 */
export const LEAD_THREAD_STATES = ['open', 'ended', 'read_only'] as const;
export const leadThreadStateSchema = z.enum(LEAD_THREAD_STATES);
export type LeadThreadState = z.infer<typeof leadThreadStateSchema>;

export const leadThreadSchema = z.object({
  state: leadThreadStateSchema,
  /** Oldest first. */
  messages: z.array(leadMessageSchema),
});
export type LeadThread = z.infer<typeof leadThreadSchema>;

/** The 409 body for a write on a thread that is `ended` or `read_only`. */
export const LEAD_THREAD_CLOSED_BODY = Object.freeze({
  error: Object.freeze({
    code: 'conflict',
    message: 'This conversation takes no new messages.',
  } as const),
} as const);

/** The 429 body for too many texts on one request in one hour. */
export const LEAD_MESSAGE_RATE_LIMITED_BODY = Object.freeze({
  error: Object.freeze({
    code: 'rate_limited',
    message: 'Too many messages. Try again later.',
  } as const),
} as const);
