import fs from 'node:fs';
import path from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BRAND } from '@/lib/brand';
import { getWaitlistInterests, joinWaitlist, leaveWaitlist } from '@/lib/api/waitlist';
import { loadFreshness } from '@/lib/connect/load';
import ConnectPage from './page';

jest.mock('@/lib/api/waitlist');
jest.mock('@/lib/connect/load', () => ({ loadFreshness: jest.fn() }));
jest.mock('@/components/connect/StreamedLists', () => ({
  IndexListsSlot: () => <p>places slot</p>,
}));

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
  });

  let pushState: jest.SpyInstance;
  beforeEach(() => {
    pushState = jest.spyOn(window.history, 'pushState').mockImplementation(() => undefined);
  });
  afterEach(() => {
    pushState.mockRestore();
    jest.clearAllMocks();
  });

  it('mounts the streamed place lists', async () => {
    await renderPage();
    expect(screen.getByText('places slot')).toBeInTheDocument();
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
