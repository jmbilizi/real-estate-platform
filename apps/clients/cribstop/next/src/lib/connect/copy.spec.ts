import { attributionLine, countLine, noChangesText, placeDescription } from './copy';
import { cityPlace } from './place';

const place = cityPlace('Alexandria', 'VA');
const fresh = { asOf: '2026-12-29T15:00:00.000Z', sources: ['brightMLS'] as const };

describe('Connect place copy', () => {
  it('says what the count covers and as of when', () => {
    expect(countLine(place, 1234, fresh)).toBe(
      'As of Dec 29, 2026, Alexandria, VA has 1,234 active listings, homes for sale and rentals together.',
    );
  });

  it('shows no figure without a count or a feed date', () => {
    expect(countLine(place, null, fresh)).toBeNull();
    expect(countLine(place, 5, null)).toBeNull();
  });

  it('names the place in the empty line', () => {
    expect(noChangesText(place)).toBe(
      'No new listings this week, price cuts or upcoming open houses are on record for Alexandria, VA.',
    );
  });

  it('attributes Bright MLS', () => {
    expect(attributionLine(fresh)).toMatch(/Bright MLS/);
    expect(placeDescription(place, fresh)).toMatch(/Source: Bright MLS/);
  });

  it('uses no word that describes people, schools, safety or character', () => {
    const text = [
      countLine(place, 5, fresh),
      noChangesText(place),
      placeDescription(place, fresh),
    ].join(' ');
    expect(text).not.toMatch(
      /safe|crime|school|famil|demograph|income|vibrant|charming|desirable|best|better|popular|quiet|walkable/i,
    );
  });
});
