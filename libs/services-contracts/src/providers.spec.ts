import { normalizeProvider, placeKeySchema, providerInputSchema } from './providers';

const ID = '0190a000-0000-7000-8000-0000000000c1';
const valid = {
  businessName: 'Sample Co',
  about: 'We do the work.',
  categoryIds: [ID],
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

describe('providerInputSchema', () => {
  it('takes a valid body and defaults the languages', () => {
    const parsed = providerInputSchema.parse(valid);
    expect(parsed.languages).toEqual([]);
  });
  it.each([
    ['no category', { categoryIds: [] }],
    ['a slug instead of an id', { categoryIds: ['plumbing'] }],
    ['no place', { servicePlaces: [] }],
    ['26 places', { servicePlaces: Array.from({ length: 26 }, (_, i) => `md|c${i}`) }],
    ['an empty name', { businessName: ' ' }],
    ['a NUL in the about text', { about: 'a\u0000b' }],
    ['negative years', { yearsInBusiness: -1 }],
    ['a field about customers', { preferredCustomers: 'families' }],
    ['a status', { status: 'approved' }],
  ])('refuses %s', (_name, patch) => {
    expect(providerInputSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
  it('removes repeated values and lower-cases ids', () => {
    const input = providerInputSchema.parse({
      ...valid,
      categoryIds: [ID.toUpperCase(), ID],
      servicePlaces: ['md|a', 'md|a'],
      languages: ['English', 'English'],
    });
    const out = normalizeProvider(input);
    expect(out.categoryIds).toEqual([ID]);
    expect(out.servicePlaces).toEqual(['md|a']);
    expect(out.languages).toEqual(['English']);
  });
});
