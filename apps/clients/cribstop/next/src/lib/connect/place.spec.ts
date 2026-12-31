import {
  cityKey,
  cityPlace,
  neighborhoodPlace,
  parsePlaceSegments,
  ROW_KINDS,
  ROW_TYPES,
  rowTitle,
} from './place';

describe('place keys and paths (#1076)', () => {
  it('builds a two-part city key and a three-part neighborhood key', () => {
    expect(cityKey({ state: 'VA', city: 'Alexandria' })).toBe('va|alexandria');
    expect(neighborhoodPlace('Del Ray', 'Alexandria', 'VA').key).toBe('va|alexandria|del ray');
  });

  it('escapes a separator inside a part', () => {
    expect(cityKey({ state: 'VA', city: 'A|B' })).toBe('va|a%7Cb');
  });

  it('keeps two cities that share a neighborhood slug apart by key, not by slug', () => {
    const a = neighborhoodPlace('Downtown', 'Alexandria', 'VA');
    const b = neighborhoodPlace('Downtown', 'Bethesda', 'MD');
    expect(a.key).not.toBe(b.key);
    expect(a.path).toBe('/connect/alexandria-va/downtown-neighborhood');
    expect(b.path).toBe('/connect/bethesda-md/downtown-neighborhood');
  });

  it('labels both kinds from names only', () => {
    expect(cityPlace('Alexandria', 'VA')).toMatchObject({
      label: 'Alexandria, VA',
      path: '/connect/alexandria-va',
    });
    expect(neighborhoodPlace('Del Ray', 'Alexandria', 'VA').label).toBe('Del Ray, Alexandria');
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

  it('parses a neighborhood', () => {
    expect(parsePlaceSegments('alexandria-va', 'del-ray-neighborhood')).toEqual({
      kind: 'neighborhood',
      cityWords: 'alexandria',
      state: 'VA',
      slug: 'del-ray',
    });
  });

  it('rejects a bad shape', () => {
    expect(parsePlaceSegments('alexandria')).toBeNull();
    expect(parsePlaceSegments('alexandria-va', 'del-ray')).toBeNull();
    expect(parsePlaceSegments('alexandria-va', '-neighborhood')).toBeNull();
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
