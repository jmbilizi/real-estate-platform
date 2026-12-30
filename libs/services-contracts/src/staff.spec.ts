import { decisionInputSchema, licenseCheckInputSchema } from './staff';

describe('staff inputs', () => {
  it('needs a reason for each decision', () => {
    expect(decisionInputSchema.safeParse({ decision: 'publish', reason: 'ok' }).success).toBe(true);
    expect(decisionInputSchema.safeParse({ decision: 'publish' }).success).toBe(false);
    expect(decisionInputSchema.safeParse({ decision: 'publish', reason: ' ' }).success).toBe(false);
    expect(decisionInputSchema.safeParse({ decision: 'verify', reason: 'ok' }).success).toBe(false);
  });
  it('takes a date and a register for a license check', () => {
    expect(
      licenseCheckInputSchema.safeParse({ checkedOn: '2026-12-01', register: 'MD DLLR' }).success,
    ).toBe(true);
    expect(licenseCheckInputSchema.safeParse({ checkedOn: 'x', register: 'MD' }).success).toBe(
      false,
    );
  });
});
