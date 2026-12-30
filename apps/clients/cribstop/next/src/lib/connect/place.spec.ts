import { cityKey, cityPlace, parsePlaceSegments, ROW_KINDS, ROW_TYPES, rowTitle } from './place';

describe('place keys and paths (#1076)', () => {
  it('builds a two-part city key', () => {
    expect(cityKey({ state: 'VA', city: 'Alexandria' })).toBe('va|alexandria');
  });

  it('escapes a separator inside a part', () => {
    expect(cityKey({ state: 'VA', city: 'A|B' })).toBe('va|a%7Cb');
  });

  it('labels a city from its name only', () => {
    expect(cityPlace('Alexandria', 'VA')).toMatchObject({
      label: 'Alexandria, VA',
      path: '/connect/alexandria-va',
    });
  });
});

describe('parsePlaceSegments', () => {
  it('parses a city', () => {
    expect(parsePlaceSegments('alexandria-va')).toEqual({
      kind: 'city',
      cityWords: 'alexandria',
      state: 'VA',
    });
    expect(parsePlaceSegments('silver-spring-md')).toMatchObject({ cityWords: 'silver spring' });
  });

  it('rejects a bad shape', () => {
    expect(parsePlaceSegments('alexandria')).toBeNull();
  });
});

describe('row titles', () => {
  it('names the listing type in every title', () => {
    for (const kind of ROW_KINDS) {
      expect(rowTitle(kind, 'sale')).toMatch(/homes for sale/);
      expect(rowTitle(kind, 'rent')).toMatch(/rentals/);
    }
    expect(ROW_TYPES).toEqual(['sale', 'rent']);
  });
});
