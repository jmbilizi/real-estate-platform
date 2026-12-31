import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { HomePlan, SavedHome } from '@cribstop/property-contracts';
import { renderWithClient } from '@/test/renderWithClient';
import { createHomePlan, listHomePlans, patchHomePlan } from '@/lib/api/home-plans';
import { listAllSavedHomes } from '@/lib/api/saved-homes';
import { openAuthModal } from '@/lib/auth-modal';
import MovePlanPage from './page';

jest.mock('@/lib/api/home-plans');
jest.mock('@/lib/api/saved-homes', () => ({ listAllSavedHomes: jest.fn() }));
jest.mock('@/lib/auth-modal', () => ({ openAuthModal: jest.fn() }));
let mockUser: { email: string } | null;
jest.mock('@/lib/context', () => ({ useApp: () => ({ user: mockUser }) }));

const HOME_A = '0190a000-0000-7000-8000-0000000000a1';
const HOME_B = '0190a000-0000-7000-8000-0000000000a2';
const aHome = (propertyId: string, address: string, listing: unknown = {}): SavedHome =>
  ({
    propertyId,
    property: { address, city: 'Bowie', state: 'MD' },
    listing,
  }) as unknown as SavedHome;
const aPlan = (homeId: string, over: Partial<HomePlan> = {}): HomePlan => ({
  id: '0190a000-0000-7000-8000-0000000000c1',
  homeId,
  intent: 'buy',
  state: 'MD',
  stage: 'looking',
  stageSetByUser: false,
  moveDate: null,
  tasks: [
    {
      id: 't1',
      kind: 'template',
      stage: 'looking',
      title: 'One',
      detail: null,
      sourceUrl: null,
      serviceSlug: null,
      done: true,
      hidden: false,
    },
    {
      id: 't2',
      kind: 'template',
      stage: 'looking',
      title: 'Two',
      detail: null,
      sourceUrl: null,
      serviceSlug: null,
      done: false,
      hidden: false,
    },
    {
      id: 't3',
      kind: 'template',
      stage: 'looking',
      title: 'Three',
      detail: null,
      sourceUrl: null,
      serviceSlug: null,
      done: false,
      hidden: true,
    },
  ],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});
const plansRead = listHomePlans as jest.Mock;
const homesRead = listAllSavedHomes as jest.Mock;

beforeEach(() => {
  mockUser = { email: 'a@b.co' };
  jest.resetAllMocks();
});

describe('MovePlanPage', () => {
  it('asks a signed-out visitor to sign in and reads nothing', async () => {
    mockUser = null;
    renderWithClient(<MovePlanPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(openAuthModal).toHaveBeenCalledWith('login');
    expect(plansRead).not.toHaveBeenCalled();
  });

  it('shows loading, then the empty state that links to saved homes', async () => {
    plansRead.mockResolvedValue({ items: [] });
    homesRead.mockResolvedValue([]);
    renderWithClient(<MovePlanPage />);
    expect(screen.getByRole('status', { name: 'Loading your move plans' })).toBeInTheDocument();
    expect(await screen.findByText('No move plans yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to saved homes' })).toHaveAttribute(
      'href',
      '/account/favorites',
    );
  });

  it('shows an error with a retry that works', async () => {
    plansRead.mockRejectedValueOnce(new Error('down'));
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    renderWithClient(<MovePlanPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent("couldn't load your move plans");
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/12 Oak St/)).toBeInTheDocument();
  });

  it('keeps the plan of a home with no listing, and says so', async () => {
    plansRead.mockResolvedValue({
      items: [aPlan(HOME_A), aPlan('0190a000-0000-7000-8000-0000000000a9', { id: 'p2' })],
    });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St', null)]);
    renderWithClient(<MovePlanPage />);
    const items = await screen.findAllByRole('listitem');
    expect(items[0]).toHaveTextContent('12 Oak St, Bowie, MD');
    expect(items[0]).toHaveTextContent('This listing is no longer shown');
    expect(items[1]).toHaveTextContent('This listing is no longer shown');
    expect(items[0]).toHaveTextContent('1 of 2 tasks done');
  });

  it('sets the stage and the move date', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    (patchHomePlan as jest.Mock).mockResolvedValue(aPlan(HOME_A));
    renderWithClient(<MovePlanPage />);
    const item = await screen.findByRole('listitem');
    expect(item).not.toHaveTextContent('no longer shown');
    await userEvent.selectOptions(within(item).getByLabelText('Stage'), 'touring');
    expect(patchHomePlan).toHaveBeenCalledWith(aPlan(HOME_A).id, { stage: 'touring' });
    await userEvent.type(within(item).getByLabelText('Move date'), '2027-03-01');
    expect(patchHomePlan).toHaveBeenLastCalledWith(aPlan(HOME_A).id, { moveDate: '2027-03-01' });
  });

  it('starts a plan from a saved home that has none', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St'), aHome(HOME_B, '9 Elm Ave')]);
    (createHomePlan as jest.Mock).mockResolvedValue(aPlan(HOME_B));
    renderWithClient(<MovePlanPage />);
    const section = await screen.findByRole('region', { name: 'Start a plan' });
    expect(section).not.toHaveTextContent('12 Oak St');
    await userEvent.click(within(section).getByRole('button', { name: 'Plan to rent' }));
    expect(createHomePlan).toHaveBeenCalledWith({ homeId: HOME_B, intent: 'rent' });
  });

  it('says so when a change fails', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    (patchHomePlan as jest.Mock).mockRejectedValue(new Error('x'));
    renderWithClient(<MovePlanPage />);
    await userEvent.selectOptions(await screen.findByLabelText('Stage'), 'moving');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not save');
  });
});
