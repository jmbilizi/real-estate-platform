import { renderToStaticMarkup } from 'react-dom/server';
import BusinessPage from './page';

describe('/business page copy', () => {
  const html = renderToStaticMarkup(<BusinessPage />);

  it('links to the profile form and explains the three steps', () => {
    expect(html).toContain('href="/business/profile"');
    expect(html).toContain('Make your profile');
    expect(html).toContain('Staff review it');
  });

  it('drops the not-open text and the planned-category grid', () => {
    expect(html).not.toMatch(/not open|planned categor|waitlist/i);
  });

  it('says staff review each profile and a place cannot be bought', () => {
    expect(html).toContain('Staff read each profile before it goes public');
    expect(html).toContain('A place in the list cannot be bought');
  });

  it('makes no claim the platform cannot back', () => {
    const text = html.replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(
      /\b(vetted|trusted|verified|insured|credentials|reviews|best|top|ranking|response time|match(es)?)\b/i,
    );
  });
});
