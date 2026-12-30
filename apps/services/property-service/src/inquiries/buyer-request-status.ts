import type { BuyerRequestStatus, LeadStatus } from '@cribstop/property-contracts';

/**
 * What the buyer reads for each lead status (#1077). `Record` makes a new lead status fail
 * type-check until it has an entry. A buyer never learns that a request was marked spam, rejected
 * or lost, or that an agent holds it and has not answered.
 */
const BUYER_STATUS: Readonly<Record<LeadStatus, BuyerRequestStatus>> = {
  new: 'received',
  verified: 'finding_agent',
  assigned: 'finding_agent',
  accepted: 'agent_accepted',
  contacted: 'agent_accepted',
  touring: 'agent_accepted',
  under_contract: 'under_contract',
  closed: 'closed',
  lost: 'closed',
  spam: 'closed',
  rejected: 'closed',
};

export function buyerStatusOf(status: LeadStatus): BuyerRequestStatus {
  return BUYER_STATUS[status];
}
