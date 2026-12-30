import { listingInputSchema, offeringSchema } from './listings';

const base = { name: 'Standard', description: 'A standard visit.', priceType: 'fixed' };

describe('offering contract', () => {
  it.each([
    ['fixed', 15000],
    ['per_hour', 4500],
    ['from', 9900],
  ])('needs an amount for %s', (priceType, amountCents) => {
    expect(offeringSchema.safeParse({ ...base, priceType }).success).toBe(false);
    expect(offeringSchema.safeParse({ ...base, priceType, amountCents }).success).toBe(true);
  });

  it.each(['quote', 'free'])('accepts no amount for %s', (priceType) => {
    expect(offeringSchema.safeParse({ ...base, priceType }).success).toBe(true);
    expect(offeringSchema.safeParse({ ...base, priceType, amountCents: 100 }).success).toBe(false);
  });

  it('refuses a float, zero, a negative and a price above the limit', () => {
    for (const amountCents of [10.5, 0, -5, 100_000_001]) {
      expect(offeringSchema.safeParse({ ...base, amountCents }).success).toBe(false);
    }
  });
});

describe('listing contract', () => {
  const listing = {
    categoryId: '0190a000-0000-7000-8000-000000000001',
    title: 'House cleaning',
    description: 'We clean homes.',
    expertise: 'Ten years.',
    placeMode: 'client_home',
    offerings: [{ ...base, amountCents: 15000 }],
  };

  it('needs 1 to 20 offerings', () => {
    expect(listingInputSchema.safeParse(listing).success).toBe(true);
    expect(listingInputSchema.safeParse({ ...listing, offerings: [] }).success).toBe(false);
    const many = Array.from({ length: 21 }, () => ({ ...base, amountCents: 100 }));
    expect(listingInputSchema.safeParse({ ...listing, offerings: many }).success).toBe(false);
  });

  it('refuses a field that is not known', () => {
    expect(listingInputSchema.safeParse({ ...listing, rating: 5 }).success).toBe(false);
  });
});
