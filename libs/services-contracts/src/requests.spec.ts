import { CONSENT_VERSION, CONSENT_WORDINGS, requestInputSchema } from './requests';

const valid = {
  professionalId: '0190a000-0000-7000-8000-0000000000c1',
  category: 'movers',
  contactName: 'Sam',
  facts: [{ label: 'Bedrooms', value: '3' }],
  answers: [],
  consentVersion: CONSENT_VERSION,
};

describe('requestInputSchema', () => {
  it('takes a brief', () => {
    expect(requestInputSchema.safeParse(valid).success).toBe(true);
  });
  it.each(['price', 'photos', 'remarks', 'agent', 'accountId', 'email'])(
    'refuses the field %s',
    (key) => {
      expect(requestInputSchema.safeParse({ ...valid, [key]: 'x' }).success).toBe(false);
    },
  );
  it('refuses an empty name and too many lines', () => {
    expect(requestInputSchema.safeParse({ ...valid, contactName: ' ' }).success).toBe(false);
    const many = Array.from({ length: 21 }, () => ({ label: 'a', value: 'b' }));
    expect(requestInputSchema.safeParse({ ...valid, facts: many }).success).toBe(false);
  });
  it('refuses a NUL character', () => {
    expect(requestInputSchema.safeParse({ ...valid, contactName: 'a\u0000b' }).success).toBe(false);
    expect(requestInputSchema.safeParse({ ...valid, notes: 'a\u0000b' }).success).toBe(false);
  });
  it('has wording for the current version', () => {
    expect(CONSENT_WORDINGS[CONSENT_VERSION]).toBeTruthy();
  });
});
