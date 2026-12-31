import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getServiceCategories, ServicesCatalogError } from '@/lib/api/services-catalog';
import { renderWithClient } from '@/test/renderWithClient';
import SearchBarServices from './SearchBarServices';

jest.mock('@/lib/api/services-catalog', () => ({
  ...jest.requireActual('@/lib/api/services-catalog'),
  getServiceCategories: jest.fn(),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/lib/context', () => ({
  useApp: () => ({ searchLocation: '', setSearchLocation: jest.fn() }),
}));

const mocked = getServiceCategories as jest.Mock;
const row = (slug: string, name: string) => ({
  id: slug,
  slug,
  name,
  summary: '',
  icon: 'users',
  engagementModel: 'lead',
  licenceRule: 'none',
  settlementService: false,
  children: [],
});

describe('SearchBarServices', () => {
  beforeEach(() => mocked.mockReset());

  it('lists the categories of the API', async () => {
    mocked.mockResolvedValue([row('zebra-care', 'Zebra Care')]);
    const user = userEvent.setup();
    renderWithClient(<SearchBarServices />);
    await user.click(screen.getByRole('button', { name: /Service type/ }));
    expect(await screen.findByRole('button', { name: 'Zebra Care' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zebra Care' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByText('Zebra Care').length).toBeGreaterThan(0);
  });

  it('says so and retries when the API fails', async () => {
    mocked.mockRejectedValueOnce(new ServicesCatalogError(503));
    mocked.mockResolvedValue([row('moss', 'Moss Work')]);
    const user = userEvent.setup();
    renderWithClient(<SearchBarServices />);
    await user.click(screen.getByRole('button', { name: /Service type/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not available right now');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Moss Work' })).toBeInTheDocument();
  });
});
