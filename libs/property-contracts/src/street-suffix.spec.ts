import { endsWithStreetSuffix, isStreetName, streetSuffixForms } from './street-suffix';

describe('streetSuffixForms', () => {
  it.each([
    ['Street', 'St'],
    ['Avenue', 'Ave'],
    ['Road', 'Rd'],
    ['Drive', 'Dr'],
    ['Lane', 'Ln'],
    ['Court', 'Ct'],
    ['Place', 'Pl'],
    ['Boulevard', 'Blvd'],
    ['Circle', 'Cir'],
    ['Terrace', 'Ter'],
    ['Parkway', 'Pkwy'],
    ['Highway', 'Hwy'],
    ['Square', 'Sq'],
    ['Trail', 'Trl'],
    ['Way', 'Way'],
  ])('gives %s and %s the same forms in any case', (full, short) => {
    const forms = streetSuffixForms(full);
    expect(forms).toEqual(expect.arrayContaining([full.toLowerCase(), short.toLowerCase()]));
    expect(streetSuffixForms(short.toUpperCase())).toBe(forms);
    expect(streetSuffixForms(`${short}.`)).toBe(forms);
  });

  it.each(['Stanton', 'Waterfront', 'Hill', 'Park', 'Wy', ''])('has none for %p', (word) => {
    expect(streetSuffixForms(word)).toBeUndefined();
  });
});

describe('isStreetName', () => {
  it.each([
    'Main St',
    'main street',
    'Park Rd',
    'Oak Avenue',
    '14th St NW',
    'H St NE',
    'Ashton Ct',
  ])('is true for %s', (text) => expect(isStreetName(text)).toBe(true));

  it.each([
    'St Michaels',
    'Street',
    'Stanton',
    'Waterfront',
    'Frederick, MD',
    'Frederick MD',
    '21701',
    '123 Main St',
    '123 Main St NW',
    'Main St, Frederick, MD',
    '',
  ])('is false for %p', (text) => expect(isStreetName(text)).toBe(false));

  it('needs a name before the suffix', () => {
    expect(endsWithStreetSuffix('St')).toBe(false);
    expect(endsWithStreetSuffix('Main St')).toBe(true);
  });
});
