import {
  BUYER_REQUEST_STATUS_LABEL,
  BUYER_REQUEST_STATUSES,
  buyerRequestSchema,
  buyerRequestsRequestSchema,
} from './buyer-requests';

describe('buyer requests contract (#1077)', () => {
  it('takes paging only, so no parameter can name an account', () => {
    expect(buyerRequestsRequestSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    for (const key of ['accountId', 'email', 'id', 'status']) {
      expect(buyerRequestsRequestSchema.safeParse({ [key]: 'x' }).success).toBe(false);
    }
  });

  it('holds exactly the reviewed fields', () => {
    expect(Object.keys(buyerRequestSchema.shape).sort()).toEqual([
      'agent',
      'id',
      'kind',
      'listing',
      'message',
      'sentAt',
      'status',
      'unreadMessages',
    ]);
    expect(Object.keys(buyerRequestSchema.shape.agent.unwrap().shape).sort()).toEqual([
      'brokerage',
      'email',
      'licenceNumber',
      'licenceStates',
      'name',
    ]);
  });

  it('labels each status', () => {
    expect(BUYER_REQUEST_STATUSES.map((s) => BUYER_REQUEST_STATUS_LABEL[s])).toEqual([
      'Received',
      'Finding an agent',
      'Agent accepted',
      'Under contract',
      'Closed',
    ]);
  });
});
