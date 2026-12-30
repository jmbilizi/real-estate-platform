import { cityPlaceKey, labelOfPlaceKey, placeFromSuggestion } from './places';

describe('places', () => {
  it('builds the two-part key of a city and the three-part key of a neighborhood', () => {
    expect(cityPlaceKey('Bethesda', 'MD')).toBe('md|bethesda');
    expect(
      placeFromSuggestion({
        kind: 'neighborhood',
        name: 'Woodmoor',
        city: 'Bethesda',
        state: 'MD',
      }),
    ).toEqual({ key: 'md|bethesda|woodmoor', label: 'Woodmoor, Bethesda, MD' });
    expect(
      placeFromSuggestion({ kind: 'city', name: 'Bethesda', city: 'Bethesda', state: 'MD' }),
    ).toEqual({
      key: 'md|bethesda',
      label: 'Bethesda, MD',
    });
  });
  it('escapes a separator inside a part', () => {
    expect(cityPlaceKey('A|B', 'MD')).toBe('md|a%7Cb');
  });
  it('does not make a place of a ZIP', () => {
    expect(
      placeFromSuggestion({
        kind: 'zip',
        name: '20814',
        city: 'Bethesda',
        state: 'MD',
        zip: '20814',
      }),
    ).toBeNull();
  });
  it('labels a stored key', () => {
    expect(labelOfPlaceKey('md|bethesda')).toBe('Bethesda, MD');
    expect(labelOfPlaceKey('md|silver spring|woodside')).toBe('Woodside, Silver Spring, MD');
  });
});
