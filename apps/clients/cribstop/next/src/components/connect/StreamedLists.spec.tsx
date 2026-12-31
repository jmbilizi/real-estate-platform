import { render, screen, within } from '@testing-library/react';
import { loadCityNeighborhoods, loadConnectIndex, loadFreshness } from '@/lib/connect/load';
import { cityPlace } from '@/lib/connect/place';
import { CityNeighborhoods, IndexLists } from './StreamedLists';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/lib/connect/load', () => ({
  INDEX_NEIGHBORHOODS_MAX: 24,
  INDEX_CITY_COUNT_MAX: 8,
  loadCityNeighborhoods: jest.fn(),
  loadConnectIndex: jest.fn(),
  loadFreshness: jest.fn(),
}));

const link = (name: string, count: number, path: string, detail: string | null = null) => ({
  key: path,
  name,
  detail,
  count,
  path,
});

describe('streamed place lists (#1076)', () => {
  it('lists the neighborhoods of a city with counts', async () => {
    (loadCityNeighborhoods as jest.Mock).mockResolvedValue({
      status: 'ok',
      links: [link('Del Ray', 12, '/connect/alexandria-va/del-ray-neighborhood')],
    });
    (loadFreshness as jest.Mock).mockResolvedValue({
      asOf: '2026-12-29T15:00:00.000Z',
      sources: ['brightMLS'],
    });
    render(await CityNeighborhoods({ place: cityPlace('Alexandria', 'VA') }));
    const nav = screen.getByRole('navigation', { name: 'Neighborhoods' });
    expect(within(nav).getByRole('link', { name: /Del Ray/ })).toHaveAttribute(
      'href',
      '/connect/alexandria-va/del-ray-neighborhood',
    );
    expect(
      screen.getByText(/with 3 or more active listings, ordered by count.*as of Dec 29, 2026/),
    ).toBeInTheDocument();
    expect(screen.getByText('12 active listings')).toBeInTheDocument();
  });

  it('shows a retry for a failed neighborhood read on a city page', async () => {
    (loadFreshness as jest.Mock).mockResolvedValue(null);
    (loadCityNeighborhoods as jest.Mock).mockResolvedValue({ status: 'failed' });
    render(await CityNeighborhoods({ place: cityPlace('Alexandria', 'VA') }));
    expect(screen.getByRole('alert')).toHaveTextContent('We could not load this list.');
  });

  it('lists cities and neighborhoods by active listing count, dated, and says so', async () => {
    (loadFreshness as jest.Mock).mockResolvedValue({
      asOf: '2026-12-29T15:00:00.000Z',
      sources: ['brightMLS'],
    });
    (loadConnectIndex as jest.Mock).mockResolvedValue({
      cities: { status: 'ok', links: [link('Alexandria, VA', 80, '/connect/alexandria-va')] },
      neighborhoods: {
        status: 'ok',
        links: [
          link('Del Ray', 12, '/connect/alexandria-va/del-ray-neighborhood', 'Alexandria, VA'),
        ],
      },
    });
    render(await IndexLists());
    const cities = screen.getByRole('navigation', { name: 'Cities' });
    expect(within(cities).getByRole('link', { name: /Alexandria, VA/ })).toHaveAttribute(
      'href',
      '/connect/alexandria-va',
    );
    expect(within(cities).getByText('80 active listings')).toBeInTheDocument();
    expect(
      screen.getByText(/^Up to 8 cities that hold the largest neighborhoods/),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Up to 24 neighborhoods/)).toBeInTheDocument();
    expect(screen.getAllByText(/as of Dec 29, 2026/)).toHaveLength(2);
  });

  it('shows a retry, not an empty list, when the places read failed', async () => {
    (loadFreshness as jest.Mock).mockResolvedValue(null);
    (loadConnectIndex as jest.Mock).mockResolvedValue({
      cities: { status: 'failed' },
      neighborhoods: { status: 'failed' },
    });
    render(await IndexLists());
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
  });

  it('hides every count when the feed date is unknown, and states the cap', async () => {
    (loadFreshness as jest.Mock).mockResolvedValue(null);
    (loadConnectIndex as jest.Mock).mockResolvedValue({
      cities: { status: 'ok', links: [link('Alexandria, VA', 80, '/connect/alexandria-va')] },
      neighborhoods: { status: 'ok', links: [] },
    });
    render(await IndexLists());
    expect(screen.queryByText(/active listings$/)).toBeNull();
    expect(screen.getByText(/^Up to 8 cities/)).toHaveTextContent(/feed date is unavailable/);
  });

  it('does not throw when a read rejects', async () => {
    (loadFreshness as jest.Mock).mockRejectedValue(new Error('down'));
    (loadConnectIndex as jest.Mock).mockRejectedValue(new Error('down'));
    (loadCityNeighborhoods as jest.Mock).mockRejectedValue(new Error('down'));
    render(await IndexLists());
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    render(await CityNeighborhoods({ place: cityPlace('Alexandria', 'VA') }));
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });
});
