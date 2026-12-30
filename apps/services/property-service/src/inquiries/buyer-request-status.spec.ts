import {
  type BuyerRequestStatus,
  LEAD_STATUSES,
  type LeadStatus,
} from '@cribstop/property-contracts';
import { buyerStatusOf } from './buyer-request-status';

const EXPECTED: [LeadStatus, BuyerRequestStatus][] = [
  ['new', 'received'],
  ['verified', 'finding_agent'],
  ['assigned', 'finding_agent'],
  ['accepted', 'agent_accepted'],
  ['contacted', 'agent_accepted'],
  ['touring', 'agent_accepted'],
  ['under_contract', 'under_contract'],
  ['closed', 'closed'],
  ['lost', 'closed'],
  ['spam', 'closed'],
  ['rejected', 'closed'],
];

describe('buyerStatusOf', () => {
  it.each(EXPECTED)('maps %s to %s', (lead, buyer) => {
    expect(buyerStatusOf(lead)).toBe(buyer);
  });

  it('has a case for each lead status', () => {
    expect(EXPECTED.map(([lead]) => lead)).toEqual([...LEAD_STATUSES]);
  });
});
