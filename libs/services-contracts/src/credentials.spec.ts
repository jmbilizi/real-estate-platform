import {
  credentialChangeSchema,
  credentialInputSchema,
  ownerCredentialSchema,
} from './credentials';

const ID = '0190a000-0000-7000-8000-000000000001';
const input = { categoryId: ID, kind: 'licence', type: 'Master plumber', number: 'MD-123' };

describe('credential contracts', () => {
  it('accepts a licence with the optional fields', () => {
    const parsed = credentialInputSchema.parse({ ...input, state: 'MD', expiresOn: '2027-05-01' });
    expect(parsed.expiresOn).toBe('2027-05-01');
  });

  it('refuses a kind that is not known, a bad date and an extra field', () => {
    expect(credentialInputSchema.safeParse({ ...input, kind: 'badge' }).success).toBe(false);
    expect(credentialInputSchema.safeParse({ ...input, expiresOn: '05/01/2027' }).success).toBe(
      false,
    );
    expect(credentialInputSchema.safeParse({ ...input, checkResult: 'valid' }).success).toBe(false);
  });

  it('does not let the owner change the kind, the category or the check', () => {
    expect(
      credentialChangeSchema.safeParse({ type: 'a', number: 'b', kind: 'insurance' }).success,
    ).toBe(false);
    expect(credentialChangeSchema.safeParse({ type: 'a', number: 'b' }).success).toBe(true);
  });

  it('describes the owner view with a null check', () => {
    expect(
      ownerCredentialSchema.parse({
        id: ID,
        categoryId: ID,
        kind: 'licence',
        type: 'a',
        number: 'b',
        state: null,
        expiresOn: null,
        checkResult: null,
        checkedAt: null,
        checkRegister: null,
        updatedAt: '2026-01-01T00:00:00.000Z',
      }).checkResult,
    ).toBeNull();
  });
});
