import { SUFFIX_ABBREVIATIONS } from '../jobs/bright-map/address-format';
import { streetPattern } from './street-match';

/** Postgres `\M` is the end of a word. JavaScript writes it as a lookahead. */
const matches = (query: string, address: string): boolean => {
  const pattern = streetPattern(query);
  return pattern === null
    ? address.toLowerCase().includes(query.toLowerCase())
    : new RegExp(pattern.replace(/\\M/g, '(?![A-Za-z0-9])'), 'i').test(address);
};

const SUFFIXES = [
  'Street',
  'Avenue',
  'Road',
  'Drive',
  'Lane',
  'Court',
  'Place',
  'Boulevard',
  'Circle',
  'Terrace',
  'Parkway',
  'Highway',
  'Square',
  'Trail',
];

describe('streetPattern', () => {
  it.each(SUFFIXES)('finds the stored form of %s, in both directions', (full) => {
    const short = SUFFIX_ABBREVIATIONS[full.toUpperCase()] as string;
    for (const stored of [full, short]) {
      for (const typed of [full, short, full.toUpperCase(), short.toLowerCase()]) {
        expect(matches(`Main ${typed}`, `12 Main ${stored}`)).toBe(true);
        expect(matches(`main ${typed} nw`, `12 Main ${stored} NW`)).toBe(true);
      }
    }
  });

  it('gives one pattern for each form', () => {
    expect(streetPattern('Fairfax Avenue')).toBe(streetPattern('Fairfax Ave'));
    expect(streetPattern('Main St')).toBe(streetPattern('Main  Street.'));
  });

  it.each(['Waterfront', 'Baltimore', 'Silver Spring', '21701', 'St Michaels', 'Stanton', 'St'])(
    'leaves %s as it is',
    (query) => expect(streetPattern(query)).toBeNull(),
  );

  it('matches a suffix as a whole word only', () => {
    expect(matches('Main St', '12 Main Station Rd')).toBe(false);
    expect(matches('Main Street', '12 Main Stanton Rd')).toBe(false);
    expect(streetPattern('Old St Michaels')).toBeNull();
    expect(streetPattern('Old Court House Rd')).toBe(String.raw`Old Court House (?:road|rd)\M\.?`);
  });

  it('keeps a unit after the suffix', () => {
    expect(matches('Main Street PH-1', '12 Main St PH-1')).toBe(true);
    expect(matches('Main Street, Baltimore', '12 Main St, Baltimore, MD')).toBe(true);
  });

  it('reads every other character as a literal', () => {
    expect(matches('a.b(c)*\\ St', '1 a.b(c)*\\ Street')).toBe(true);
    expect(matches('a.b St', '1 axb Street')).toBe(false);
    expect(matches('***:x St', '1 x Street')).toBe(false);
  });
});
