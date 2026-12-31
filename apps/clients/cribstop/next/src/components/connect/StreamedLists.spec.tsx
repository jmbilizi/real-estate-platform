import { render, screen, within } from '@testing-library/react';
import { loadCityNeighborhoods, loadFreshness } from '@/lib/connect/load';
import { cityPlace } from '@/lib/connect/place';
import { CityNeighborhoods } from './StreamedLists';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/lib/connect/load', () => ({
  loadCityNeighborhoods: jest.fn(),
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

  it('does not throw when a read rejects', async () => {
    (loadFreshness as jest.Mock).mockRejectedValue(new Error('down'));
    (loadCityNeighborhoods as jest.Mock).mockRejectedValue(new Error('down'));
    render(await CityNeighborhoods({ place: cityPlace('Alexandria', 'VA') }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
});
