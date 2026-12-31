import { citiesRequestSchema, citiesResponseSchema } from './cities';

describe('citiesRequestSchema (#1264)', () => {
  it('needs a state and applies the defaults', () => {
    expect(citiesRequestSchema.safeParse({}).success).toBe(false);
    expect(citiesRequestSchema.parse({ state: 'md' })).toEqual({
      state: ['MD'],
      listingType: 'all',
      minCount: 1,
      limit: 24,
      offset: 0,
    });
  });

  it('takes two states, upper-cased, sorted and without repeats', () => {
    const parsed = citiesRequestSchema.parse({ state: ['va', 'MD', 'md'] });
    expect(parsed.state).toEqual(['MD', 'VA']);
  });

  it('rejects an unknown parameter, a bad state and an out-of-range number', () => {
    expect(citiesRequestSchema.safeParse({ state: 'MD', sort: 'name' }).success).toBe(false);
    expect(citiesRequestSchema.safeParse({ state: 'Maryland' }).success).toBe(false);
    expect(citiesRequestSchema.safeParse({ state: 'MD', limit: '0' }).success).toBe(false);
    expect(citiesRequestSchema.safeParse({ state: 'MD', limit: '101' }).success).toBe(false);
    expect(citiesRequestSchema.safeParse({ state: 'MD', minCount: '0' }).success).toBe(false);
  });
});

describe('citiesResponseSchema (#1264)', () => {
  it('holds cities with a positive count', () => {
    expect(
      citiesResponseSchema.safeParse({
        cities: [{ city: 'Frederick', state: 'MD', count: 490 }],
        total: 1,
      }).success,
    ).toBe(true);
    expect(
      citiesResponseSchema.safeParse({
        cities: [{ city: 'Frederick', state: 'MD', count: 0 }],
        total: 1,
      }).success,
    ).toBe(false);
  });
});
