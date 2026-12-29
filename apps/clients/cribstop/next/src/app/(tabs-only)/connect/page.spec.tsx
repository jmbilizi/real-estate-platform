import fs from 'node:fs';
import path from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BRAND } from '@/lib/brand';
import { getWaitlistInterests, joinWaitlist, leaveWaitlist } from '@/lib/api/waitlist';
import { loadConnectIndex, loadFreshness } from '@/lib/connect/load';
import ConnectPage from './page';

jest.mock('@/lib/api/waitlist');
jest.mock('@/lib/connect/load', () => ({ loadConnectIndex: jest.fn(), loadFreshness: jest.fn() }));

const mockToast = jest.fn();
jest.mock('@/lib/useToast', () => ({ useToast: () => ({ toast: mockToast }) }));

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), refresh: jest.fn() }),
  usePathname: () => '/connect',
  useSearchParams: () => new URLSearchParams(),
}));

let mockUser: { email: string } | null = null;
jest.mock('@/lib/context', () => ({
  useApp: () => ({ user: mockUser, sessionLoading: false }),
}));

const mockedGet = getWaitlistInterests as jest.Mock;
const mockedJoin = joinWaitlist as jest.Mock;
const mockedLeave = leaveWaitlist as jest.Mock;

const link = (name: string, count: number, path: string, detail: string | null = null) => ({
  key: path,
  name,
  detail,
  count,
  path,
});

async function renderPage() {
  return render(await ConnectPage());
}

describe('ConnectPage', () => {
  beforeEach(() => {
    mockUser = null;
    mockedGet.mockResolvedValue([]);
    mockedJoin.mockResolvedValue(undefined);
    mockedLeave.mockResolvedValue(undefined);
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
  });

  let pushState: jest.SpyInstance;
  beforeEach(() => {
    pushState = jest.spyOn(window.history, 'pushState').mockImplementation(() => undefined);
  });
  afterEach(() => {
    pushState.mockRestore();
    jest.clearAllMocks();
  });

  it('lists cities and neighborhoods by active listing count, dated, and says so', async () => {
    await renderPage();
    const cities = screen.getByRole('navigation', { name: 'Cities' });
    expect(within(cities).getByRole('link', { name: /Alexandria, VA/ })).toHaveAttribute(
      'href',
      '/connect/alexandria-va',
    );
    expect(within(cities).getByText('80 active listings')).toBeInTheDocument();
    expect(screen.getAllByText(/Highest count first, then by name/)).toHaveLength(2);
    expect(screen.getAllByText(/as of Dec 29, 2026/).length).toBeGreaterThan(0);
  });

  it('shows a retry, not an empty list, when the places read failed', async () => {
    (loadConnectIndex as jest.Mock).mockResolvedValue({
      cities: { status: 'failed' },
      neighborhoods: { status: 'failed' },
    });
    await renderPage();
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
  });

  it('sends an anonymous visitor to the login modal and joins after sign-in', async () => {
    const user = userEvent.setup();
    const view = await renderPage();

    await user.click(await screen.findByRole('button', { name: 'Join the Waitlist' }));
    expect(pushState).toHaveBeenCalledWith(null, '', '/?modal=login');
    expect(mockedJoin).not.toHaveBeenCalled();

    mockUser = { email: 'a@example.com' };
    view.rerender(await ConnectPage());
    await waitFor(() => expect(mockedJoin).toHaveBeenCalledWith('connect'));
    expect(await screen.findByRole('button', { name: /You're on the list/ })).toBeInTheDocument();
  });

  it('shows the joined state on revisit and withdraws', async () => {
    mockUser = { email: 'a@example.com' };
    mockedGet.mockResolvedValue(['connect']);
    const user = userEvent.setup();
    await renderPage();

    await user.click(await screen.findByRole('button', { name: /You're on the list/ }));
    await waitFor(() => expect(mockedLeave).toHaveBeenCalledWith('connect'));
    expect(await screen.findByRole('button', { name: 'Join the Waitlist' })).toBeInTheDocument();
  });

  it('joins and rolls back with a toast when the request fails', async () => {
    mockUser = { email: 'a@example.com' };
    mockedJoin.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    await renderPage();

    await user.click(await screen.findByRole('button', { name: 'Join the Waitlist' }));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expect(await screen.findByRole('button', { name: 'Join the Waitlist' })).toBeInTheDocument();
  });

  it('says posting is not open and shows no fabricated members, posts or engagement', async () => {
    const { container } = await renderPage();
    const text = container.textContent ?? '';
    expect(text).toMatch(/Posting is not open yet/);
    expect(text).not.toMatch(/\d+ members|trending|replies|Sarah|Marcus|Lisa/i);
    expect(text).not.toMatch(/[♥💬]/);
    expect(screen.getByRole('link', { name: 'Fair Housing statement' })).toHaveAttribute(
      'href',
      '/fair-housing',
    );
  });

  it('names the pillar from brand.ts and never hardcodes it', async () => {
    const { container } = await renderPage();
    expect(container.textContent).toContain(BRAND.pillars.connect);
    expect(container.textContent).not.toMatch(/Community|CribStop/);

    const source = fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');
    expect(source).not.toMatch(/Community|CribStop|['"`>]Connect[ <'"`]/);
  });
});
