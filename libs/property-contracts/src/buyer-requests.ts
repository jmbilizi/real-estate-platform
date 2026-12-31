import { z } from 'zod';
import { idSchema } from './common';
import { listingCardSchema } from './listing-card';
import { inquiryKindSchema } from './listing-inquiry';
import { savedHomesRequestSchema } from './saved-homes';
import { AGENT_BROKERAGE, licenceStateSchema } from './staff';

/**
 * "My requests" (#1077). A buyer reads only the requests of the calling account. The shape holds no
 * internal lead status, note, staff id, decline or consent record.
 */

export const BUYER_REQUEST_STATUSES = [
  'received',
  'finding_agent',
  'agent_accepted',
  'under_contract',
  'closed',
] as const;
export const buyerRequestStatusSchema = z.enum(BUYER_REQUEST_STATUSES);
export type BuyerRequestStatus = z.infer<typeof buyerRequestStatusSchema>;

/** The words a buyer reads for each status. */
export const BUYER_REQUEST_STATUS_LABEL: Readonly<Record<BuyerRequestStatus, string>> = {
  received: 'Received',
  finding_agent: 'Finding an agent',
  agent_accepted: 'Agent accepted',
  under_contract: 'Under contract',
  closed: 'Closed',
};

/** The agent who accepted. The email is the email of the agent's account. */
export const buyerRequestAgentSchema = z.object({
  name: z.string(),
  licenceNumber: z.string(),
  licenceStates: z.array(licenceStateSchema),
  brokerage: z.literal(AGENT_BROKERAGE),
  email: z.string(),
});
export type BuyerRequestAgent = z.infer<typeof buyerRequestAgentSchema>;

export const buyerRequestSchema = z.object({
  id: idSchema,
  kind: inquiryKindSchema,
  sentAt: z.iso.datetime(),
  /** The caller's own text. Null when the caller sent none. */
  message: z.string().nullable(),
  /**
   * The listing the request is about, with the same masking and attribution as search. Null when
   * the listing no longer displays.
   */
  listing: listingCardSchema.nullable(),
  status: buyerRequestStatusSchema,
  /** Messages from the agent that the buyer has not read. */
  unreadMessages: z.number().int().nonnegative(),
  /**
   * Null unless an active agent holds the request and accepted it. Also null when account-service
   * cannot supply the agent's email.
   */
  agent: buyerRequestAgentSchema.nullable(),
});
export type BuyerRequest = z.infer<typeof buyerRequestSchema>;

/** Paging only. The account comes from the credential, never from a parameter. */
export const buyerRequestsRequestSchema = savedHomesRequestSchema;
export type BuyerRequestsRequest = z.output<typeof buyerRequestsRequestSchema>;

export const buyerRequestsEnvelopeSchema = z.object({
  results: z.array(buyerRequestSchema),
  /** Exact count of the account's requests. */
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  pageCount: z.number().int().nonnegative(),
});
export type BuyerRequestsEnvelope = z.infer<typeof buyerRequestsEnvelopeSchema>;
