import { render, screen, within } from '@testing-library/react';
import { aListingCardRow } from '@/test/fixtures';
import { cityPlace, neighborhoodPlace } from '@/lib/connect/place';
import type { PlaceRow } from '@/lib/connect/load';
import PlaceView, { PlaceError } from './PlaceView';

const mockApp = { toggleSave: jest.fn(), isSaved: () => false, user: null, sessionLoading: false };
jest.mock('@/lib/context', () => ({ useApp: () => mockApp }));
const mockToast = jest.fn();
jest.mock('@/lib/useToast', () => ({ useToast: () => ({ toast: mockToast }) }));
const refresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh }),
  usePathname: () => '/connect/alexandria-va',
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/lib/api/waitlist', () => ({
  getWaitlistInterests: jest.fn(async () => []),
  joinWaitlist: jest.fn(),
  leaveWaitlist: jest.fn(),
}));

const fresh = { asOf: '2026-12-29T15:00:00.000Z', sources: ['brightMLS'] as const };
const ok = (id: string, kind: PlaceRow['kind'], type: PlaceRow['type'], n: number): PlaceRow => ({
  id,
  kind,
  type,
  title: `${kind} ${type}`,
  status: 'ok',
  listings: Array.from({ length: n }, (_, i) => aListingCardRow({ id: `${id}-${i}` })),
});
const failed = (id: string): PlaceRow => ({
  id,
  kind: 'new',
  type: 'sale',
  title: 'New this week: homes for sale',
  status: 'failed',
});

const city = cityPlace('Alexandria', 'VA');
const links = {
  status: 'ok' as const,
  links: [
    {
      key: 'a',
      name: 'Del Ray',
      detail: null,
      count: 12,
      path: '/connect/alexandria-va/del-ray-neighborhood',
    },
  ],
};

describe('PlaceView (#1076)', () => {
  it('renders only the rows that hold listings, each titled by type', () => {
    render(
      <PlaceView
        place={city}
        activeCount={20}
        freshness={fresh}
        neighborhoods={links}
        rows={[
          { ...ok('r1', 'new', 'sale', 2), title: 'New this week: homes for sale' },
          { ...ok('r2', 'price-cuts', 'sale', 0), title: 'Price cuts: homes for sale' },
          { ...ok('r3', 'open-houses', 'rent', 1), title: 'Upcoming open houses: rentals' },
        ]}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'New this week: homes for sale' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Upcoming open houses: rentals' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Price cuts: homes for sale' })).toBeNull();
    expect(screen.getAllByText('Real Broker, LLC').length).toBeGreaterThanOrEqual(3);
  });

  it('says no home changes are on record when every row is empty, and shows no error', () => {
    render(
      <PlaceView
        place={city}
        activeCount={20}
        freshness={fresh}
        neighborhoods={links}
        rows={[ok('r1', 'new', 'sale', 0), ok('r2', 'new', 'rent', 0)]}
      />,
    );
    expect(
      screen.getByText('No home changes are on record for Alexandria, VA this week.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Try|Tap to retry/)).toBeNull();
  });

  it('shows a retry card, not the empty text, when a row read failed', () => {
    render(
      <PlaceView
        place={city}
        activeCount={20}
        freshness={fresh}
        neighborhoods={links}
        rows={[failed('r1'), ok('r2', 'new', 'rent', 0)]}
      />,
    );
    expect(screen.queryByText(/No home changes are on record/)).toBeNull();
    expect(screen.getByText('Tap to retry')).toBeInTheDocument();
  });

  it('lists neighborhoods on a city page with counts, and not on a neighborhood page', () => {
    const { rerender } = render(
      <PlaceView place={city} activeCount={20} freshness={fresh} neighborhoods={links} rows={[]} />,
    );
    const nav = screen.getByRole('navigation', { name: 'Neighborhoods' });
    expect(within(nav).getByRole('link', { name: /Del Ray/ })).toHaveAttribute(
      'href',
      '/connect/alexandria-va/del-ray-neighborhood',
    );
    expect(within(nav).getByText('12 active listings')).toBeInTheDocument();

    rerender(
      <PlaceView
        place={neighborhoodPlace('Del Ray', 'Alexandria', 'VA')}
        activeCount={12}
        freshness={fresh}
        neighborhoods={null}
        rows={[]}
      />,
    );
    expect(screen.queryByRole('navigation', { name: 'Neighborhoods' })).toBeNull();
    expect(screen.getByRole('link', { name: 'All of Alexandria, VA' })).toBeInTheDocument();
  });

  it('shows a retry for a failed neighborhood list', () => {
    render(
      <PlaceView
        place={city}
        activeCount={20}
        freshness={fresh}
        neighborhoods={{ status: 'failed' }}
        rows={[]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('We could not load this list.');
  });

  it('holds the posts notice, the waitlist button, and no member, post or count', () => {
    const { container } = render(
      <PlaceView place={city} activeCount={20} freshness={fresh} neighborhoods={links} rows={[]} />,
    );
    expect(screen.getByRole('heading', { name: 'Posts' })).toBeInTheDocument();
    expect(screen.getByText(/Posting is not open yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join the Waitlist' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\d+ members|replies|trending|Sarah|Marcus|Lisa/i);
  });

  it('dates the count, names the source and links the Fair Housing page', () => {
    render(
      <PlaceView
        place={city}
        activeCount={1234}
        freshness={fresh}
        neighborhoods={null}
        rows={[]}
      />,
    );
    expect(
      screen.getByText(
        'As of Dec 29, 2026, Alexandria, VA has 1,234 active listings, homes for sale and rentals together.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Listing information provided by Bright MLS/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Fair Housing statement' })).toHaveAttribute(
      'href',
      '/fair-housing',
    );
    expect(screen.getByText(/Places come from listing data/)).toBeInTheDocument();
  });

  it('shows no figure when the feed date is unknown', () => {
    render(
      <PlaceView place={city} activeCount={1234} freshness={null} neighborhoods={null} rows={[]} />,
    );
    expect(screen.queryByText(/active listings/)).toBeNull();
  });

  it('error state offers a retry', () => {
    render(<PlaceError />);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
