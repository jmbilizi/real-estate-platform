import { render, screen } from '@testing-library/react';
import { loadProfessionals } from '@/lib/api/services-server';
import CategoryPage from './page';

jest.mock('@/lib/api/services-server');
jest.mock('@/components/services/PlaceSearch', () => ({
  __esModule: true,
  default: () => <div data-testid="place-search" />,
}));
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
jest.mock('next/navigation', () => ({ notFound: () => mockNotFound() }));

const mocked = loadProfessionals as jest.Mock;
const pro = {
  id: '3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5b',
  businessName: 'Sample Movers',
  about: 'Sample.',
  categories: ['movers'],
  servicePlaces: ['md|silver spring'],
  licenseChecked: { checkedOn: '2026-12-01', register: 'Sample register' },
};

async function show(category: string, search: { place?: string; cursor?: string } = {}) {
  render(
    await CategoryPage({
      params: Promise.resolve({ category }),
      searchParams: Promise.resolve(search),
    }),
  );
}

describe('CategoryPage', () => {
  beforeEach(() => mocked.mockReset());

  it('gives 404 for an unknown category', async () => {
    await expect(
      CategoryPage({
        params: Promise.resolve({ category: 'astrology' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('says the order changes every day and nobody can pay', async () => {
    await show('movers');
    expect(
      screen.getByText('The order changes every day. Nobody can pay for a place in this list.'),
    ).toBeInTheDocument();
    expect(mocked).not.toHaveBeenCalled();
  });

  it('shows a card with a link and the check date', async () => {
    mocked.mockResolvedValue({
      status: 'ready',
      list: { date: '2026-12-30', items: [pro], nextCursor: null },
    });
    await show('movers', { place: 'md|silver spring' });
    expect(mocked).toHaveBeenCalledWith({
      category: 'movers',
      place: 'md|silver spring',
      cursor: undefined,
    });
    expect(screen.getByRole('link', { name: 'Sample Movers' })).toHaveAttribute(
      'href',
      `/services/pro/${pro.id}`,
    );
    expect(
      screen.getByText(/License checked by Cribstop staff on December 1, 2026/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Show more/)).not.toBeInTheDocument();
  });

  it('offers the next page when the service gives a cursor', async () => {
    mocked.mockResolvedValue({
      status: 'ready',
      list: { date: '2026-12-30', items: [pro], nextCursor: 'abc' },
    });
    await show('movers', { place: 'md|silver spring' });
    expect(screen.getByRole('link', { name: 'Show more' }).getAttribute('href')).toContain(
      'cursor=abc',
    );
  });

  it('says plainly when nobody is listed, with the brief, and shows no other place', async () => {
    mocked.mockResolvedValue({
      status: 'ready',
      list: { date: '2026-12-30', items: [], nextCursor: null },
    });
    await show('movers', { place: 'md|silver spring' });
    expect(
      screen.getByText('No professional is listed for this job and place yet.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /home brief for movers/ })).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('says so for a bad place and for a failed read', async () => {
    mocked.mockResolvedValue({ status: 'bad-place' });
    await show('movers', { place: 'Nowhere' });
    expect(screen.getByText(/not valid/)).toBeInTheDocument();
  });

  it('says so for a failed read', async () => {
    mocked.mockResolvedValue({ status: 'error' });
    await show('movers', { place: 'md|silver spring' });
    expect(screen.getByText(/could not load the list/)).toBeInTheDocument();
  });
});
