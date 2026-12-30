import { CONSENT_VERSION, requestInputSchema } from '@services/contracts';
import { EMPTY_DRAFT, NO_HOME } from './brief';
import { getCategory } from './categories';
import { buildRequestInput } from './send';

const HOME = '11111111-1111-4111-8111-111111111111';
const PRO = '0190a000-0000-7000-8000-0000000000c1';
const category = getCategory('movers')!;

describe('buildRequestInput', () => {
  it('builds an input the contract accepts, with the version and no other key', () => {
    const input = buildRequestInput({
      category,
      proId: PRO,
      contactName: ' Sam ',
      draft: {
        ...EMPTY_DRAFT,
        homeId: HOME,
        address: ' 1 Sample St ',
        facts: [
          { key: 'beds', label: 'Bedrooms', value: '3', fromListing: true },
          { key: 'baths', label: 'Bathrooms', value: ' ', fromListing: false },
        ],
        answers: { 'move-date': '2027-01-15', elevator: '' },
        notes: ' Second floor. ',
      },
    });
    expect(requestInputSchema.safeParse(input).success).toBe(true);
    expect(input.consentVersion).toBe(CONSENT_VERSION);
    expect(input.contactName).toBe('Sam');
    expect(input.homeId).toBe(HOME);
    expect(input.facts).toEqual([{ label: 'Bedrooms', value: '3' }]);
    expect(input.answers).toEqual([{ label: 'Move date', value: '2027-01-15' }]);
    expect(Object.keys(input).sort()).toEqual(
      [
        'address',
        'answers',
        'category',
        'consentVersion',
        'contactName',
        'facts',
        'homeId',
        'notes',
        'professionalId',
      ].sort(),
    );
  });

  it('leaves out the home id for no home and omits empty address and notes', () => {
    const input = buildRequestInput({
      category,
      proId: PRO,
      contactName: 'Sam',
      draft: { ...EMPTY_DRAFT, homeId: NO_HOME },
    });
    expect(input).not.toHaveProperty('homeId');
    expect(input).not.toHaveProperty('address');
    expect(input).not.toHaveProperty('notes');
    expect(requestInputSchema.safeParse(input).success).toBe(true);
  });

  it('cuts a long answer to the contract size', () => {
    const input = buildRequestInput({
      category,
      proId: PRO,
      contactName: 'Sam',
      draft: { ...EMPTY_DRAFT, homeId: NO_HOME, answers: { 'move-to': 'x'.repeat(500) } },
    });
    expect(input.answers[0]?.value).toHaveLength(300);
    expect(requestInputSchema.safeParse(input).success).toBe(true);
  });
});
