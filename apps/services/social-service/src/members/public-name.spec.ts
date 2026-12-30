import { suggestPublicName } from './public-name';

describe('suggestPublicName', () => {
  it.each([
    ['Jane Doe', 'Jane D.'],
    ['jane marie doe', 'jane D.'],
    ['Jane', 'Jane'],
    ['  Zoë  Álvarez ', 'Zoë Á.'],
  ])('turns %j into %j', (input, expected) => {
    expect(suggestPublicName(input)).toBe(expected);
  });

  it.each([null, undefined, '', '   ', 'jane@example.com', '123 456'])(
    'gives null for %j',
    (input) => {
      expect(suggestPublicName(input)).toBeNull();
    },
  );
});
