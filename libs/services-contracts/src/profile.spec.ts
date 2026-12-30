import {
  normalizeProfile,
  placeKeySchema,
  profileInputSchema,
  SERVICE_CATEGORY_IDS,
} from './profile';

const valid = {
  businessName: 'Acme Movers',
  about: 'We move homes.',
  categories: ['movers'],
  servicePlaces: ['md|bethesda'],
};

describe('placeKeySchema', () => {
  it.each([
    'md|bethesda',
    'md|bethesda|woodmoor',
    'va|st%7Cx|a%25b',
    'md|silver spring',
    'dc|washington|capitol hill',
    'md|st. michaels',
  ])('accepts %s', (key) => {
    expect(placeKeySchema.safeParse(key).success).toBe(true);
  });
  it.each([
    '',
    'md',
    'MD|bethesda',
    'md|Bethesda',
    'md||x',
    'md|a|b|c',
    'maryland|a',
    'md|a%2',
    'md|   ',
    'md| x',
    'md|x ',
    'md|a\tb',
    'md|a\nb',
  ])('rejects %j', (key) => {
    expect(placeKeySchema.safeParse(key).success).toBe(false);
  });
});

describe('profileInputSchema', () => {
  it('has the ten category ids', () => {
    expect(SERVICE_CATEGORY_IDS).toHaveLength(10);
  });
  it('accepts a minimal profile', () => {
    expect(profileInputSchema.safeParse(valid).success).toBe(true);
  });
  it('rejects a field about customers', () => {
    expect(profileInputSchema.safeParse({ ...valid, preferredCustomers: 'x' }).success).toBe(false);
  });
  it.each([
    ['about over 1000', { about: 'a'.repeat(1001) }],
    ['no category', { categories: [] }],
    ['unknown category', { categories: ['lenders'] }],
    ['no place', { servicePlaces: [] }],
    ['26 places', { servicePlaces: Array.from({ length: 26 }, (_, i) => `md|c${i}`) }],
    ['bad place', { servicePlaces: ['Bethesda'] }],
    ['bad website', { website: 'javascript:alert(1)' }],
    ['unknown license key', { license: { type: 'x', foo: 1 } }],
  ])('rejects %s', (_name, patch) => {
    expect(profileInputSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
  it('removes repeated categories and places', () => {
    const parsed = profileInputSchema.parse({
      ...valid,
      categories: ['movers', 'movers'],
      servicePlaces: ['md|a', 'md|a'],
    });
    const out = normalizeProfile(parsed);
    expect(out.categories).toEqual(['movers']);
    expect(out.servicePlaces).toEqual(['md|a']);
  });
});
