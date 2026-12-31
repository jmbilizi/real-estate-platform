import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { HomePlan, SavedHome } from '@cribstop/property-contracts';
import { renderWithClient } from '@/test/renderWithClient';
import { listHomePlans, patchHomePlan } from '@/lib/api/home-plans';
import { getHomeLine } from '@/lib/api/home-line';
import { listAllSavedHomes } from '@/lib/api/saved-homes';
import { openAuthModal } from '@/lib/auth-modal';
import MovePlanPage from './page';

jest.mock('@/lib/api/home-plans');
jest.mock('@/lib/api/home-line', () => ({ getHomeLine: jest.fn() }));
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
const lineRead = getHomeLine as jest.Mock;

beforeEach(() => {
  mockUser = { email: 'a@b.co' };
  jest.resetAllMocks();
  lineRead.mockResolvedValue({ state: 'shown', title: '12 Oak St, Bowie, MD 20715' });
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

  it('says "no longer shown" only when the listing read says the home is gone', async () => {
    plansRead.mockResolvedValue({
      items: [aPlan(HOME_A), aPlan('0190a000-0000-7000-8000-0000000000a9', { id: 'p2' })],
    });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    lineRead.mockImplementation(async (id: string) =>
      id === HOME_A ? { state: 'shown', title: '12 Oak St, Bowie, MD 20715' } : { state: 'gone' },
    );
    renderWithClient(<MovePlanPage />);
    const items = (await screen.findAllByRole('heading', { level: 2 })).map(
      (heading) => heading.closest('li') as HTMLElement,
    );
    expect(await within(items[0]).findByText('12 Oak St, Bowie, MD 20715')).toBeInTheDocument();
    expect(items[0]).not.toHaveTextContent('no longer shown');
    expect(
      await within(items[1]).findByText('This listing is no longer shown'),
    ).toBeInTheDocument();
  });

  it('shows the address of a live home that is not saved', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_B)] });
    homesRead.mockResolvedValue([]);
    lineRead.mockResolvedValue({ state: 'shown', title: '9 Elm Ave, Laurel, MD 20707' });
    renderWithClient(<MovePlanPage />);
    expect(await screen.findByText('9 Elm Ave, Laurel, MD 20707')).toBeInTheDocument();
    expect(screen.queryByText(/no longer shown/)).toBeNull();
  });

  it('makes no claim when the listing read fails', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A), aPlan(HOME_B, { id: 'p2' })] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    lineRead.mockRejectedValue(new Error('down'));
    renderWithClient(<MovePlanPage />);
    expect(await screen.findByText('12 Oak St, Bowie, MD')).toBeInTheDocument();
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.queryByText(/no longer shown/)).toBeNull();
  });

  it('counts done and open over the tasks that are not hidden', async () => {
    const hiddenDone = { ...aPlan(HOME_A).tasks[0], hidden: true };
    plansRead.mockResolvedValue({
      items: [
        aPlan(HOME_A, { tasks: [hiddenDone, aPlan(HOME_A).tasks[1]] }),
        aPlan(HOME_B, { id: 'p2', tasks: [hiddenDone] }),
      ],
    });
    homesRead.mockResolvedValue([]);
    renderWithClient(<MovePlanPage />);
    expect(await screen.findByText('0 of 1 task done')).toBeInTheDocument();
    expect(screen.getByText('No tasks')).toBeInTheDocument();
  });

  it('sets the stage, and the date only when a full date is picked or the field is left', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    (patchHomePlan as jest.Mock).mockResolvedValue(aPlan(HOME_A));
    renderWithClient(<MovePlanPage />);
    const stage = await screen.findByLabelText(/^Stage/);
    expect(stage).toHaveAccessibleName(/12 Oak St/);
    await userEvent.selectOptions(stage, 'touring');
    expect(patchHomePlan).toHaveBeenCalledWith(aPlan(HOME_A).id, { stage: 'touring' });
    expect(stage).toBeEnabled();
    (patchHomePlan as jest.Mock).mockClear();

    const date = screen.getByLabelText(/^Move date/);
    await userEvent.type(date, '2027-03-01');
    expect(patchHomePlan).not.toHaveBeenCalled();
    await userEvent.tab();
    expect(patchHomePlan).toHaveBeenCalledTimes(1);
    expect(patchHomePlan).toHaveBeenCalledWith(aPlan(HOME_A).id, { moveDate: '2027-03-01' });
    (patchHomePlan as jest.Mock).mockClear();

    await waitFor(() => expect(date.closest('li')).toHaveAttribute('aria-busy', 'false'));
    // A picked day keeps focus in the field. It saves after a pause.
    fireEvent.change(date, { target: { value: '2027-04-02' } });
    expect(patchHomePlan).not.toHaveBeenCalled();
    await waitFor(
      () =>
        expect(patchHomePlan).toHaveBeenCalledWith(aPlan(HOME_A).id, { moveDate: '2027-04-02' }),
      { timeout: 3000 },
    );
  });

  it('refuses a year outside the range and sends nothing', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    renderWithClient(<MovePlanPage />);
    await userEvent.type(await screen.findByLabelText(/^Move date/), '0002-03-01');
    await userEvent.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent('Pick a date from 2020 to 2100');
    expect(patchHomePlan).not.toHaveBeenCalled();
  });

  it('sends a change made while another saves, in order, and shows both at once', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    const finish: ((plan: HomePlan) => void)[] = [];
    (patchHomePlan as jest.Mock).mockImplementation(
      () => new Promise((resolve) => finish.push(resolve)),
    );
    renderWithClient(<MovePlanPage />);
    const date = await screen.findByLabelText(/^Move date/);
    const stage = screen.getByLabelText(/^Stage/);
    await userEvent.type(date, '2027-03-01');
    await userEvent.selectOptions(stage, 'touring');
    await waitFor(() => expect(stage).toHaveValue('touring'));
    expect(date).toHaveValue('2027-03-01');
    expect(patchHomePlan).toHaveBeenCalledTimes(1);

    const reads = plansRead.mock.calls.length;
    const stored = { moveDate: '2027-03-01', stage: 'touring', stageSetByUser: true } as const;
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A, stored)] });
    finish[0](aPlan(HOME_A));
    await waitFor(() => expect(patchHomePlan).toHaveBeenCalledTimes(2));
    expect((patchHomePlan as jest.Mock).mock.calls.map(([, patch]) => patch)).toEqual([
      { moveDate: '2027-03-01' },
      { stage: 'touring' },
    ]);
    // No read between the two: it would show the old stage.
    expect(plansRead).toHaveBeenCalledTimes(reads);
    finish[1](aPlan(HOME_A));
    await waitFor(() => expect(plansRead).toHaveBeenCalledTimes(reads + 1));
    expect(stage).toHaveValue('touring');
  });

  it('says so when a change fails', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    (patchHomePlan as jest.Mock).mockRejectedValue(new Error('x'));
    renderWithClient(<MovePlanPage />);
    await userEvent.selectOptions(await screen.findByLabelText(/^Stage/), 'moving');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not save');
    // The page goes back to what the service holds.
    await waitFor(() => expect(screen.getByLabelText(/^Stage/)).toHaveValue(''));
  });
});
