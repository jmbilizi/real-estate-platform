import { parsePlaceKey } from './place-key';

describe('parsePlaceKey', () => {
  it('reads a city key', () => {
    expect(parsePlaceKey('md|bethesda')).toEqual({ kind: 'city', state: 'md', city: 'bethesda' });
  });

  it('reads a neighborhood key and unescapes the parts', () => {
    expect(parsePlaceKey('md|bethesda|a%7Cb%25')).toEqual({
      kind: 'neighborhood',
      state: 'md',
      city: 'bethesda',
      name: 'a|b%',
    });
  });

  it.each([
    '',
    'md',
    'maryland|bethesda',
    'MD|Bethesda',
    'md||x',
    'md|a|',
    'md|a|b|c',
    'x'.repeat(201),
  ])('refuses %j', (key) => {
    expect(parsePlaceKey(key)).toBeNull();
  });
});
