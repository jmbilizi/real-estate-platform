import { render, screen } from '@testing-library/react';

const notFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
jest.mock('next/navigation', () => ({
  notFound: () => notFound(),
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/connect/page-data', () => ({
  resolveRoute: jest.fn(),
  freshness: jest.fn(async () => ({ asOf: '2026-12-29T15:00:00.000Z', sources: ['brightMLS'] })),
}));
jest.mock('@/lib/connect/load', () => ({
  loadPlaceRows: jest.fn(async () => []),
  loadCityNeighborhoods: jest.fn(async () => ({ status: 'ok', links: [] })),
}));
jest.mock('@/components/connect/PlaceView', () => ({
  __esModule: true,
  default: ({ place }: { place: { label: string } }) => <h1>{place.label}</h1>,
  PlaceError: () => <p>retry state</p>,
}));

import { resolveRoute } from '@/lib/connect/page-data';
import { cityPlace, neighborhoodPlace } from '@/lib/connect/place';
import { placeMetadata, PlaceRoute } from '@/lib/connect/route';

const resolve = resolveRoute as jest.Mock;
const OLD = process.env.SITE_ORIGIN;
afterEach(() => {
  process.env.SITE_ORIGIN = OLD;
  jest.clearAllMocks();
});

describe('place routes (#1076)', () => {
  it('answers 404 for a place with no match', async () => {
    resolve.mockResolvedValue({ status: 'not-found' });
    await expect(PlaceRoute({ city: 'nowhere-va' })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalled();
  });

  it('renders a retry state when the lookup failed, never a 404', async () => {
    resolve.mockResolvedValue({ status: 'error' });
    render(await PlaceRoute({ city: 'alexandria-va' }));
    expect(screen.getByText('retry state')).toBeInTheDocument();
    expect(notFound).not.toHaveBeenCalled();
    expect((await placeMetadata('alexandria-va')).robots).toEqual({ index: false });
  });

  it('renders a city place and a neighborhood place', async () => {
    resolve.mockResolvedValue({
      status: 'found',
      place: cityPlace('Alexandria', 'VA'),
      activeCount: 5,
    });
    render(await PlaceRoute({ city: 'alexandria-va' }));
    expect(screen.getByRole('heading', { name: 'Alexandria, VA' })).toBeInTheDocument();

    resolve.mockResolvedValue({
      status: 'found',
      place: neighborhoodPlace('Del Ray', 'Alexandria', 'VA'),
      activeCount: 3,
    });
    render(await PlaceRoute({ city: 'alexandria-va', neighborhood: 'del-ray-neighborhood' }));
    expect(screen.getByRole('heading', { name: 'Del Ray, Alexandria' })).toBeInTheDocument();
  });

  it('indexes a place with listings, with a canonical URL', async () => {
    process.env.SITE_ORIGIN = 'https://cribstop.example';
    resolve.mockResolvedValue({
      status: 'found',
      place: cityPlace('Alexandria', 'VA'),
      activeCount: 5,
    });
    const meta = await placeMetadata('alexandria-va');
    expect(meta.robots).toEqual({ index: true, follow: true });
    expect(meta.alternates?.canonical).toBe('https://cribstop.example/connect/alexandria-va');
  });

  it('marks a place with no active listing, or an unknown count, noindex', async () => {
    resolve.mockResolvedValue({
      status: 'found',
      place: cityPlace('Alexandria', 'VA'),
      activeCount: 0,
    });
    expect((await placeMetadata('alexandria-va')).robots).toEqual({ index: false, follow: true });
    resolve.mockResolvedValue({
      status: 'found',
      place: cityPlace('Alexandria', 'VA'),
      activeCount: null,
    });
    expect((await placeMetadata('alexandria-va')).robots).toEqual({ index: false, follow: true });
  });
});
