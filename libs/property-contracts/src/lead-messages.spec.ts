import {
  LEAD_MESSAGE_MAX_LENGTH,
  leadMessageRequestSchema,
  leadMessageSchema,
} from './lead-messages';

describe('lead messages contract (#1091)', () => {
  it('takes a body only, so no field can name a sender', () => {
    expect(leadMessageRequestSchema.safeParse({ body: 'Hi' }).success).toBe(true);
    for (const extra of ['sender', 'senderRole', 'accountId', 'leadId']) {
      expect(leadMessageRequestSchema.safeParse({ body: 'Hi', [extra]: 'x' }).success).toBe(false);
    }
  });

  it('refuses a blank body and a body over the limit', () => {
    expect(leadMessageRequestSchema.safeParse({ body: ' \n ' }).success).toBe(false);
    expect(
      leadMessageRequestSchema.safeParse({ body: 'x'.repeat(LEAD_MESSAGE_MAX_LENGTH) }).success,
    ).toBe(true);
    expect(
      leadMessageRequestSchema.safeParse({ body: 'x'.repeat(LEAD_MESSAGE_MAX_LENGTH + 1) }).success,
    ).toBe(false);
  });

  it('holds exactly the reviewed fields', () => {
    expect(Object.keys(leadMessageSchema.shape).sort()).toEqual(['body', 'id', 'sender', 'sentAt']);
  });
});
