import fs from 'node:fs';
import path from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BRAND } from '@/lib/brand';
import { getWaitlistInterests, joinWaitlist, leaveWaitlist } from '@/lib/api/waitlist';
import { getServiceCategories, ServicesCatalogError } from '@/lib/api/services-catalog';
import { renderWithClient } from '@/test/renderWithClient';
import ServicesPage from './page';

jest.mock('@/lib/api/waitlist');
jest.mock('@/lib/api/services-catalog', () => ({
  ...jest.requireActual('@/lib/api/services-catalog'),
  getServiceCategories: jest.fn(),
}));

const mockToast = jest.fn();
jest.mock('@/lib/useToast', () => ({ useToast: () => ({ toast: mockToast }) }));

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
  usePathname: () => '/services',
  useSearchParams: () => new URLSearchParams(),
}));

let mockUser: { email: string } | null = null;
jest.mock('@/lib/context', () => ({
  useApp: () => ({ user: mockUser, sessionLoading: false }),
}));

const mockedCategories = getServiceCategories as jest.Mock;
const category = (slug: string, name: string, icon = 'users', children: string[] = []) => ({
  id: `id-${slug}`,
  slug,
  name,
  summary: `${name} summary.`,
  icon,
  engagementModel: 'lead',
  licenceRule: 'none',
  settlementService: false,
  children: children.map((c) => ({
    id: `id-${c}`,
    slug: c,
    name: c,
    summary: '',
    icon: 'tool',
    engagementModel: 'lead',
    licenceRule: 'none',
    settlementService: false,
  })),
});

const mockedGet = getWaitlistInterests as jest.Mock;
const mockedJoin = joinWaitlist as jest.Mock;
const mockedLeave = leaveWaitlist as jest.Mock;

const consumer = () => screen.getByRole('region', { name: 'Be the first to know' });
const provider = () => screen.getByRole('region', { name: 'Do you offer a home service?' });

describe('ServicesPage', () => {
  beforeEach(() => {
    mockUser = null;
    mockedCategories.mockResolvedValue([category('zebra-care', 'Zebra Care')]);
    mockedGet.mockResolvedValue([]);
    mockedJoin.mockResolvedValue(undefined);
    mockedLeave.mockResolvedValue(undefined);
  });

  let pushState: jest.SpyInstance;
  beforeEach(() => {
    pushState = jest.spyOn(window.history, 'pushState').mockImplementation(() => undefined);
  });
  afterEach(() => {
    pushState.mockRestore();
    jest.clearAllMocks();
  });

  it('sends an anonymous consumer to the login modal and joins after sign-in', async () => {
    const user = userEvent.setup();
    const view = renderWithClient(<ServicesPage />);

    await user.click(await within(consumer()).findByRole('button', { name: 'Join the Waitlist' }));
    expect(pushState).toHaveBeenCalledWith(null, '', '/?modal=login');
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockedJoin).not.toHaveBeenCalled();

    mockUser = { email: 'a@example.com' };
    view.rerender(<ServicesPage />);
    await waitFor(() => expect(mockedJoin).toHaveBeenCalledWith('services-consumer'));
    expect(
      await within(consumer()).findByRole('button', { name: /You're on the list/ }),
    ).toBeInTheDocument();
    expect(
      within(provider()).getByRole('button', { name: 'Register your interest' }),
    ).toBeInTheDocument();
  });

  it('sends an anonymous provider to the login modal and joins after sign-in', async () => {
    const user = userEvent.setup();
    const view = renderWithClient(<ServicesPage />);

    await user.click(
      await within(provider()).findByRole('button', { name: 'Register your interest' }),
    );
    expect(pushState).toHaveBeenCalledWith(null, '', '/?modal=login');
    expect(mockPush).not.toHaveBeenCalled();

    mockUser = { email: 'a@example.com' };
    view.rerender(<ServicesPage />);
    await waitFor(() => expect(mockedJoin).toHaveBeenCalledWith('services-provider'));
  });

  it('shows each joined state on revisit and withdraws one kind only', async () => {
    mockUser = { email: 'a@example.com' };
    mockedGet.mockResolvedValue(['services-consumer', 'services-provider']);
    const user = userEvent.setup();
    renderWithClient(<ServicesPage />);

    const button = await within(provider()).findByRole('button', { name: /You're on the list/ });
    expect(
      within(consumer()).getByRole('button', { name: /You're on the list/ }),
    ).toBeInTheDocument();

    await user.click(button);
    await waitFor(() => expect(mockedLeave).toHaveBeenCalledWith('services-provider'));
    expect(mockedLeave).toHaveBeenCalledTimes(1);
    expect(
      await within(provider()).findByRole('button', { name: 'Register your interest' }),
    ).toBeInTheDocument();
    expect(
      within(consumer()).getByRole('button', { name: /You're on the list/ }),
    ).toBeInTheDocument();
  });

  it('joins and rolls back with a toast when the request fails', async () => {
    mockUser = { email: 'a@example.com' };
    mockedJoin.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderWithClient(<ServicesPage />);

    await user.click(await within(consumer()).findByRole('button', { name: 'Join the Waitlist' }));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expect(
      await within(consumer()).findByRole('button', { name: 'Join the Waitlist' }),
    ).toBeInTheDocument();
  });

  it('shows each category of the API, its children and an icon, with no link', async () => {
    mockedCategories.mockResolvedValue([
      category('zebra-care', 'Zebra Care', 'not-an-icon', ['Stripes']),
      category('moss', 'Moss Work', 'leaf'),
    ]);
    renderWithClient(<ServicesPage />);
    const region = within(await screen.findByRole('region', { name: 'Kinds of work' }));
    expect(await region.findByText('Zebra Care')).toBeInTheDocument();
    expect(region.getByText('Moss Work')).toBeInTheDocument();
    expect(region.getByText('Stripes')).toBeInTheDocument();
    expect(region.getAllByRole('listitem')).toHaveLength(2);
    expect(region.queryAllByRole('link')).toHaveLength(0);
    expect(region.getAllByText(/summary\./)).toHaveLength(2);
  });

  it('notes the settlement services and only those', async () => {
    mockedCategories.mockResolvedValue([
      { ...category('zebra-lend', 'Zebra Lending'), settlementService: true },
      category('moss', 'Moss Work'),
    ]);
    renderWithClient(<ServicesPage />);
    expect(await screen.findAllByText(/Real estate settlement service/)).toHaveLength(1);
  });

  it('shows a message and a retry when the API fails, and no list', async () => {
    mockedCategories.mockRejectedValueOnce(new ServicesCatalogError(503));
    const user = userEvent.setup();
    renderWithClient(<ServicesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not load the kinds of work',
    );
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Zebra Care')).toBeInTheDocument();
  });

  it('says so when the API holds no category', async () => {
    mockedCategories.mockResolvedValue([]);
    renderWithClient(<ServicesPage />);
    expect(await screen.findByText(/No kinds of work are listed yet/)).toBeInTheDocument();
  });

  it('says what a visitor can do today and keeps both sign-ups', async () => {
    renderWithClient(<ServicesPage />);
    expect(screen.getByText(/you cannot book or send a request today/)).toBeInTheDocument();
    expect(
      await within(consumer()).findByRole('button', { name: 'Join the Waitlist' }),
    ).toBeInTheDocument();
    expect(
      within(provider()).getByRole('button', { name: 'Register your interest' }),
    ).toBeInTheDocument();
  });

  it('renders no fabricated counts, names, ratings, fees or network claims', async () => {
    const { container } = renderWithClient(<ServicesPage />);
    await screen.findByText('Zebra Care');
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\d/);
    expect(text).not.toMatch(
      /rating|review|stars?|verified|vetted|certified|trusted|licensed|referral|commission|fee|free|discount|save|best|top-rated|first-time/i,
    );
  });

  it('names the pillar from brand.ts and holds no category list in code', () => {
    const { container } = renderWithClient(<ServicesPage />);
    expect(container.textContent).toContain(BRAND.pillars.services);
    expect(container.textContent).not.toMatch(/CribStop/);

    const source = fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');
    expect(source).not.toMatch(/CribStop|['"`>]Services[ <'"`]/);
    expect(source).not.toMatch(/Mortgage|Plumbing|Movers|Inspector|Attorney|Roofing/);
  });
});
