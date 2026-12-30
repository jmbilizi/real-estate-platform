import { render, screen } from '@testing-library/react';
import { cityPlace } from '@/lib/connect/place';
import PlaceView, { PlaceError } from './PlaceView';

const mockApp = { toggleSave: jest.fn(), isSaved: () => false, user: null, sessionLoading: false };
jest.mock('@/lib/context', () => ({ useApp: () => mockApp }));
const mockToast = jest.fn();
jest.mock('@/lib/useToast', () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  usePathname: () => '/connect/alexandria-va',
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/lib/api/waitlist', () => ({
  getWaitlistInterests: jest.fn(async () => []),
  joinWaitlist: jest.fn(),
  leaveWaitlist: jest.fn(),
}));

const fresh = { asOf: '2026-12-29T15:00:00.000Z', sources: ['brightMLS'] as const };
const city = cityPlace('Alexandria', 'VA');

describe('PlaceView (#1076)', () => {
  it('links to homes for sale and for rent in the city', () => {
    render(<PlaceView place={city} activeCount={20} freshness={fresh} />);
    expect(screen.getByRole('link', { name: 'Homes for sale in Alexandria, VA' })).toHaveAttribute(
      'href',
      expect.stringContaining('/homes-for-sale'),
    );
    expect(screen.getByRole('link', { name: 'Homes for rent in Alexandria, VA' })).toHaveAttribute(
      'href',
      expect.stringContaining('/homes-for-rent'),
    );
  });

  it('holds the posts notice, the waitlist button, and no member, post or count', () => {
    const { container } = render(<PlaceView place={city} activeCount={20} freshness={fresh} />);
    expect(screen.getByRole('heading', { name: 'Posts' })).toBeInTheDocument();
    expect(screen.getByText(/Posting is not open yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join the Waitlist' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\d+ members|replies|trending|Sarah|Marcus|Lisa/i);
  });

  it('dates the count, names the source and links the Fair Housing page', () => {
    render(<PlaceView place={city} activeCount={1234} freshness={fresh} />);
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
    render(<PlaceView place={city} activeCount={1234} freshness={null} />);
    expect(screen.queryByText(/active listings/)).toBeNull();
  });

  it('error state offers a retry', () => {
    render(<PlaceError />);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
