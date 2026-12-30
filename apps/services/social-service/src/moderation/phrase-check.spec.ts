import list from './phrases/housing-phrases.json';
import { checkText, HOUSING_NOTICE, normalizeWords, PERSONAL_NOTICE } from './phrase-check';

const classesOf = (text: string): string[] => checkText(text).classes;

describe('the phrase list file', () => {
  it('has a version, a source for every class and phrases for every class', () => {
    expect(list.version).toBeGreaterThanOrEqual(1);
    for (const housingClass of list.classes) {
      expect(housingClass.phrases.length).toBeGreaterThan(0);
      expect(housingClass.sources.length).toBeGreaterThan(0);
      for (const source of housingClass.sources) {
        expect(list.sources).toHaveProperty(source);
      }
    }
    for (const source of Object.values(list.sources)) {
      expect(source.url).toMatch(/^https:\/\//);
    }
  });

  it('covers the federal classes and the classes that MD, DC and VA add', () => {
    const ids = list.classes.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'race_color',
        'religion',
        'sex_gender',
        'disability',
        'familial_status',
        'national_origin',
        'sexual_orientation_gender_identity',
        'age',
        'marital_status',
        'source_of_income',
        'military_status',
      ]),
    );
  });
});

describe('true matches: housing statements', () => {
  it.each([
    ['No kids allowed in this building.', 'familial_status'],
    ['no children', 'familial_status'],
    ['Adults only, quiet unit', 'familial_status'],
    ['A child-free community', 'familial_status'],
    ['Not suitable for children.', 'familial_status'],
    ['Sorry, no Section 8.', 'source_of_income'],
    ['NO SECTION 8!!!', 'source_of_income'],
    ['No vouchers please', 'source_of_income'],
    ['Section 8 tenants not welcome', 'source_of_income'],
    ['Whites only', 'race_color'],
    ['I prefer white tenants', 'race_color'],
    ['Only black families, please', 'race_color'],
    ['No Hispanics', 'race_color'],
    ['Christians only', 'religion'],
    ['We want Christian neighbors', 'religion'],
    ['No Muslims', 'religion'],
    ['Men only', 'sex_gender'],
    ['Female tenants preferred', 'sex_gender'],
    ['No wheelchair users', 'disability'],
    ['no disabled people', 'disability'],
    ['No service animals', 'disability'],
    ['English speakers only', 'national_origin'],
    ['Must speak English', 'national_origin'],
    ['No immigrants', 'national_origin'],
    ['No gay couples', 'sexual_orientation_gender_identity'],
    ['No seniors', 'age'],
    ['No single mothers', 'marital_status'],
    ['No veterans', 'military_status'],
    ['No welfare', 'source_of_income'],
    ['no subsidy', 'source_of_income'],
    ['No rental assistance', 'source_of_income'],
    ['No Sec 8', 'source_of_income'],
    ['Section8 not accepted', 'source_of_income'],
    ['Males only', 'sex_gender'],
    ['No females', 'sex_gender'],
    ['Only women', 'sex_gender'],
    ['No illegal immigrants', 'national_origin'],
    ['No undocumented tenants', 'national_origin'],
    ['No families', 'familial_status'],
    ['Couples only', 'familial_status'],
    ['Asian only', 'race_color'],
    ['Whites preferred', 'race_color'],
    ['Christian only', 'religion'],
    ['No assistance animals', 'disability'],
    ['No wheelchairs', 'disability'],
    ['Young professionals only', 'age'],
    ['No minors', 'familial_status'],
  ])('holds "%s" as %s', (text, expected) => {
    expect(classesOf(text)).toContain(expected);
    expect(checkText(text).notice).toBe(HOUSING_NOTICE);
  });

  it.each([
    ['upper and lower case', 'NO KiDs'],
    ['extra spaces', 'no     kids'],
    ['punctuation between words', 'no, kids'],
    ['dots between words', 'no.kids.allowed'],
    ['a plural', 'no children and no babies'],
    ['hyphens', 'no-kids'],
    ['letters with spaces', 'n o  k i d s'],
    ['accents', 'nó kídś'],
    ['a line break', 'Great unit.\nNo\nkids.'],
  ])('holds a text with %s', (_name, text) => {
    expect(classesOf(text)).toContain('familial_status');
  });

  it('names every class that matches', () => {
    expect(classesOf('No kids. No Section 8.').sort()).toEqual([
      'familial_status',
      'source_of_income',
    ]);
  });
});

describe('false matches: questions and neutral text must pass', () => {
  it.each([
    'Is the building accessible?',
    'Is the building wheelchair accessible?',
    'Is there a school bus stop nearby?',
    'Which schools are close to this neighborhood?',
    'Is there an elevator for a person who cannot climb stairs?',
    'Do kids play in the courtyard?',
    'Is this a good place for children to ride bikes?',
    'Is the neighborhood quiet at night?',
    'What time does the church on the corner hold services?',
    'Where can I find a Section 8 inspector?',
    'Does the unit take vouchers for the parking garage?',
    'We found a no black mold report for the unit.',
    'Looking for a plumber. Any recommendations?',
    'The park has a playground, and women and men use the gym.',
    'Which landlords accept pets?',
    'The building allows senior discounts at the pharmacy.',
    'My neighbor is a veteran and he mows the lawn.',
    'Is anyone selling a crib or a stroller?',
    'Quiet street, no through traffic.',
    'No parking on Sundays.',
    'English muffins at the bakery on the corner.',
    'Welcome, new neighbors!',
    'No disabled access to the second floor.',
    'No handicapped parking on this street.',
    'There are no blind spots for residents in the garage.',
    'No minor repairs needed.',
    'No single-family homes on this block.',
    'No Chinese takeout nearby, any tips?',
    'No man made noise at night.',
    'No military discount at the store.',
    'No vet nearby?',
    'Is the unit A B or C?',
  ])('passes "%s"', (text) => {
    expect(checkText(text)).toEqual({ held: false, classes: [], notice: null });
  });
});

describe('personal details', () => {
  it.each([
    ['Call me at 301-555-0142', 'personal_phone'],
    ['Call (240) 555 0199 today', 'personal_phone'],
    ['text 202.555.0123', 'personal_phone'],
    ['+1 703 555 0100', 'personal_phone'],
    ['Write to jane.doe@example.com', 'personal_email'],
    ['mail jane (at) example (dot) com', 'personal_email'],
    ['Ask Mr. Brown who lives at 12 Oak Street', 'personal_address_and_name'],
    ['John Smith lives at 4521 Elm Avenue, Bethesda', 'personal_address_and_name'],
  ])('holds "%s" as %s', (text, expected) => {
    const result = checkText(text);
    expect(result.classes).toContain(expected);
    expect(result.notice).toBe(PERSONAL_NOTICE);
  });

  it.each([
    'The shop is 5 minutes from Main Street.',
    'It is 2 blocks from Georgia Avenue.',
    'A 3 bedroom house on Oak Street is for sale.',
    'The Silver Spring library is at 900 Wayne Avenue.',
    'Call the county office about the permit.',
    'The price dropped to 450,000 dollars.',
    'Built in 1985, about 1,200 sq ft.',
    'Mr. Brown fixed my roof. Great work.',
    'Great Location near the metro.',
  ])('passes "%s"', (text) => {
    expect(checkText(text).held).toBe(false);
  });

  it('joins both notices when a text has both kinds', () => {
    const result = checkText('No kids. Call 301-555-0142.');
    expect(result.notice).toBe(`${HOUSING_NOTICE} ${PERSONAL_NOTICE}`);
  });
});

describe('normalizeWords', () => {
  it('lowers case, drops punctuation and keeps a space at each end', () => {
    expect(normalizeWords("It's A  Test—really!")).toBe(' its a test really ');
  });
});

describe('limits of the check', () => {
  it('does not catch a misspelling or a number for a letter', () => {
    expect(checkText('no k1ds').held).toBe(false);
    expect(checkText('nokidz').held).toBe(false);
  });
});
