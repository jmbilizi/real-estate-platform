import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CONSENT_VERSION, CONSENT_WORDINGS } from '@services/contracts';
import { getProfile } from '@/lib/api/account';
import { EMPTY_DRAFT, NO_HOME } from '@/lib/services/brief';
import { getCategory } from '@/lib/services/categories';
import { renderWithClient } from '@/test/renderWithClient';
import SendBrief from './SendBrief';

jest.mock('@/lib/api/account', () => ({
  ...jest.requireActual('@/lib/api/account'),
  getProfile: jest.fn(),
}));
let mockUser: { email: string } | null = null;
jest.mock('@/lib/context', () => ({ useApp: () => ({ user: mockUser }) }));
const mockOpen = jest.fn();
jest.mock('@/lib/auth-modal', () => ({ openAuthModal: (m: string) => mockOpen(m) }));

const PRO = '0190a000-0000-7000-8000-0000000000c1';
const category = getCategory('movers')!;
const draft = { ...EMPTY_DRAFT, homeId: NO_HOME, answers: { 'move-date': '2027-01-15' } };
const profile = { email: 'sam@example.test', emailConfirmed: true, displayName: 'Sam' };

const pro = {
  id: PRO,
  businessName: 'Sample Movers',
  about: 'x',
  categories: ['movers'],
  servicePlaces: ['md|a'],
  licenseChecked: null,
};

let fetchMock: jest.Mock;
const answer = (routes: Record<string, () => unknown>) => {
  fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    const make = routes[key];
    if (!make) throw new Error(`Unexpected ${key}`);
    return make();
  });
  global.fetch = fetchMock as unknown as typeof fetch;
};
const ok =
  (status: number, body: unknown = {}) =>
  () => ({ ok: status < 400, status, json: async () => body });
const realFetch = global.fetch;

const show = () => renderWithClient(<SendBrief category={category} draft={draft} proId={PRO} />);

describe('SendBrief', () => {
  beforeEach(() => {
    mockUser = null;
    mockOpen.mockReset();
    (getProfile as jest.Mock).mockReset().mockResolvedValue(profile);
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('asks a signed-out visitor to sign in and offers both entries', async () => {
    answer({ [`GET /api/services/professionals/${PRO}`]: ok(200, pro) });
    show();
    expect(
      await screen.findByText(/Sign in to send this brief to Sample Movers/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(mockOpen).toHaveBeenCalledWith('login');
  });

  it('says plainly when the professional is not listed', async () => {
    answer({ [`GET /api/services/professionals/${PRO}`]: ok(404) });
    show();
    expect(await screen.findByText(/not listed now/)).toBeInTheDocument();
    expect(screen.getByText(/copy or print/)).toBeInTheDocument();
  });

  it('tells an account with an unconfirmed email what to do', async () => {
    mockUser = { email: 'sam@example.test' };
    (getProfile as jest.Mock).mockResolvedValue({ ...profile, emailConfirmed: false });
    answer({ [`GET /api/services/professionals/${PRO}`]: ok(200, pro) });
    show();
    expect(
      await screen.findByText(/Confirm your email address before you send/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send to/ })).not.toBeInTheDocument();
  });

  it('shows what goes to the professional, needs the consent, and sends', async () => {
    mockUser = { email: 'sam@example.test' };
    answer({
      [`GET /api/services/professionals/${PRO}`]: ok(200, pro),
      'POST /api/services/requests': ok(201, { id: 'r1', state: 'open' }),
    });
    show();
    const send = await screen.findByRole('button', { name: 'Send to Sample Movers' });
    expect(screen.getByText('What Sample Movers gets')).toBeInTheDocument();
    expect(screen.getByText('sam@example.test')).toBeInTheDocument();
    expect(screen.getByText('2027-01-15')).toBeInTheDocument();
    expect(screen.getByText(CONSENT_WORDINGS[CONSENT_VERSION]!)).toBeInTheDocument();
    expect(send).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox'));
    expect(send).toBeEnabled();
    await userEvent.click(send);

    expect(await screen.findByText('Sent to Sample Movers.')).toBeInTheDocument();
    expect(
      screen.getByText('The answer shows in Cribstop. No email goes out.'),
    ).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!;
    const body = JSON.parse(post[1].body);
    expect(body.professionalId).toBe(PRO);
    expect(body.consentVersion).toBe(CONSENT_VERSION);
    expect(body).not.toHaveProperty('email');
  });

  it('shows the message for an open request that exists', async () => {
    mockUser = { email: 'sam@example.test' };
    answer({
      [`GET /api/services/professionals/${PRO}`]: ok(200, pro),
      'POST /api/services/requests': ok(409),
    });
    show();
    await userEvent.click(await screen.findByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Send to Sample Movers' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/already have an open request/),
    );
  });
});
