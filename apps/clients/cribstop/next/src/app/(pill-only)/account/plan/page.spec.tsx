import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { HomePlan, SavedHome } from '@cribstop/property-contracts';
import { renderWithClient } from '@/test/renderWithClient';
import {
  addHomePlanTask,
  createHomePlan,
  deleteHomePlanTask,
  listHomePlans,
  patchHomePlan,
  patchHomePlanTask,
  PlanApiError,
} from '@/lib/api/home-plans';
import { getMyRequests } from '@/lib/api/requests';
import { getHomeLine } from '@/lib/api/home-line';
import { listAllSavedHomes } from '@/lib/api/saved-homes';
import { openAuthModal } from '@/lib/auth-modal';
import MovePlanPage from './page';

jest.mock('@/lib/api/home-plans', () => ({
  ...jest.requireActual('@/lib/api/home-plans'),
  listHomePlans: jest.fn(),
  createHomePlan: jest.fn(),
  patchHomePlan: jest.fn(),
  addHomePlanTask: jest.fn(),
  patchHomePlanTask: jest.fn(),
  deleteHomePlanTask: jest.fn(),
}));
jest.mock('@/lib/api/requests', () => ({ getMyRequests: jest.fn() }));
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
const requestsRead = getMyRequests as jest.Mock;
const HOME_R = '0190a000-0000-7000-8000-0000000000a5';

beforeEach(() => {
  mockUser = { email: 'a@b.co' };
  jest.resetAllMocks();
  lineRead.mockResolvedValue({ state: 'shown', title: '12 Oak St, Bowie, MD 20715' });
  requestsRead.mockResolvedValue({ results: [] });
});

const HOME = '12 Oak St, Bowie, MD 20715';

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
    expect(await screen.findByRole('heading', { name: /12 Oak St/ })).toBeInTheDocument();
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

  it('starts a plan from a saved home that has none', async () => {
    plansRead.mockResolvedValue({ items: [aPlan(HOME_A)] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St'), aHome(HOME_B, '9 Elm Ave')]);
    (createHomePlan as jest.Mock).mockResolvedValue(aPlan(HOME_B));
    renderWithClient(<MovePlanPage />);
    const section = await screen.findByRole('region', { name: 'Start a plan' });
    expect(section).not.toHaveTextContent('12 Oak St');
    await userEvent.click(within(section).getByRole('button', { name: /^Plan to rent/ }));
    expect(createHomePlan).toHaveBeenCalledWith({ homeId: HOME_B, intent: 'rent' });
  });

  it('starts a plan from a request, and not twice for one home', async () => {
    plansRead.mockResolvedValue({ items: [] });
    homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
    requestsRead.mockResolvedValue({
      results: [
        { listing: { propertyId: HOME_R, address: '5 Pine Rd', city: 'Laurel', state: 'MD' } },
        { listing: { propertyId: HOME_A, address: '12 Oak St', city: 'Bowie', state: 'MD' } },
        { listing: null },
      ],
    });
    (createHomePlan as jest.Mock).mockResolvedValue(aPlan(HOME_R));
    renderWithClient(<MovePlanPage />);
    const section = await screen.findByRole('region', { name: 'Start a plan' });
    expect(within(section).getAllByRole('listitem')).toHaveLength(2);
    const row = within(section).getByText('5 Pine Rd, Laurel, MD').closest('li') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /^Plan to buy/ }));
    expect(createHomePlan).toHaveBeenCalledWith({ homeId: HOME_R, intent: 'buy' });
  });

  describe('tasks', () => {
    const task = (id: string, over: Partial<HomePlan['tasks'][number]> = {}) => ({
      id,
      kind: 'template' as const,
      stage: 'looking' as const,
      title: `Task ${id}`,
      detail: null,
      sourceUrl: null,
      serviceSlug: null,
      done: false,
      hidden: false,
      ...over,
    });
    const planWith = (tasks: HomePlan['tasks']) => aPlan(HOME_A, { tasks });
    const open = async () => {
      homesRead.mockResolvedValue([aHome(HOME_A, '12 Oak St')]);
      renderWithClient(<MovePlanPage />);
      await userEvent.click(await screen.findByText('Tasks'));
    };

    it('counts after a check and then a hide, over the tasks that are not hidden', async () => {
      plansRead
        .mockResolvedValueOnce({ items: [planWith([task('a'), task('b')])] })
        .mockResolvedValueOnce({ items: [planWith([task('a', { done: true }), task('b')])] })
        .mockResolvedValue({
          items: [planWith([task('a', { done: true, hidden: true }), task('b')])],
        });
      (patchHomePlanTask as jest.Mock).mockResolvedValue(aPlan(HOME_A));
      await open();
      expect(screen.getByText('0 of 2 tasks done')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Task a' }));
      expect(await screen.findByText('1 of 2 tasks done')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /^Hide: Task a/ }));
      expect(await screen.findByText('0 of 1 task done')).toBeInTheDocument();
      expect(patchHomePlanTask).toHaveBeenLastCalledWith(aPlan(HOME_A).id, 'a', { hidden: true });
    });

    it('shows a hidden task again', async () => {
      plansRead.mockResolvedValue({ items: [planWith([task('a', { hidden: true })])] });
      (patchHomePlanTask as jest.Mock).mockResolvedValue(aPlan(HOME_A));
      await open();
      await userEvent.click(screen.getByRole('button', { name: 'Show hidden tasks (1)' }));
      await userEvent.click(screen.getByRole('button', { name: /^Show again: Task a/ }));
      expect(patchHomePlanTask).toHaveBeenCalledWith(aPlan(HOME_A).id, 'a', { hidden: false });
    });

    it('saves two quick checks in order, and shows both at once', async () => {
      plansRead.mockResolvedValue({ items: [planWith([task('a'), task('b')])] });
      const finish: ((plan: HomePlan) => void)[] = [];
      (patchHomePlanTask as jest.Mock).mockImplementation(
        () => new Promise((resolve) => finish.push(resolve)),
      );
      await open();
      const box = screen.getByRole('checkbox', { name: 'Task b' });
      await userEvent.click(screen.getByRole('checkbox', { name: 'Task a' }));
      await userEvent.click(box);
      expect(await screen.findByText('2 of 2 tasks done')).toBeInTheDocument();
      expect(box).toHaveFocus();
      expect(patchHomePlanTask).toHaveBeenCalledTimes(1);
      finish[0](aPlan(HOME_A));
      await waitFor(() => expect(patchHomePlanTask).toHaveBeenCalledTimes(2));
      expect((patchHomePlanTask as jest.Mock).mock.calls.map((call) => call.slice(1))).toEqual([
        ['a', { done: true }],
        ['b', { done: true }],
      ]);
      expect(screen.getByText('2 of 2 tasks done')).toBeInTheDocument();
      finish[1](aPlan(HOME_A));
    });

    it('sends one call for a double click on Hide, and one for each of two rows', async () => {
      plansRead.mockResolvedValue({ items: [planWith([task('a'), task('b'), task('c')])] });
      const finish: ((plan: HomePlan) => void)[] = [];
      (patchHomePlanTask as jest.Mock).mockImplementation(
        () => new Promise((resolve) => finish.push(resolve)),
      );
      await open();
      const hide = (id: string) =>
        screen.getByRole('button', { name: `Hide: Task ${id}, ${HOME}` });
      await userEvent.dblClick(hide('a'));
      await userEvent.click(hide('b'));
      finish[0](aPlan(HOME_A));
      await waitFor(() => expect(patchHomePlanTask).toHaveBeenCalledTimes(2));
      finish[1](aPlan(HOME_A));
      expect((patchHomePlanTask as jest.Mock).mock.calls.map(([, id]) => id)).toEqual(['a', 'b']);
    });

    it('moves focus to the next task after a hide, and to Tasks after the last one', async () => {
      const both = planWith([task('a'), task('b')]);
      plansRead
        .mockResolvedValueOnce({ items: [both] })
        .mockResolvedValueOnce({ items: [planWith([task('b')])] })
        .mockResolvedValue({ items: [planWith([])] });
      (patchHomePlanTask as jest.Mock).mockResolvedValue(aPlan(HOME_A));
      await open();
      await userEvent.click(screen.getByRole('button', { name: /^Hide: Task a/ }));
      await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Task b' })).toHaveFocus());
      await userEvent.click(screen.getByRole('button', { name: /^Hide: Task b/ }));
      await waitFor(() => expect(screen.getByText('Tasks')).toHaveFocus());
    });

    it('removes an added task, and gives a template task no remove button', async () => {
      plansRead.mockResolvedValue({
        items: [planWith([task('a'), task('u1', { kind: 'custom', title: 'Pack books' })])],
      });
      (deleteHomePlanTask as jest.Mock).mockResolvedValue(aPlan(HOME_A));
      await open();
      expect(screen.queryByRole('button', { name: /^Remove: Task a/ })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: /^Remove: Pack books/ }));
      expect(deleteHomePlanTask).toHaveBeenCalledWith(aPlan(HOME_A).id, 'u1');
    });

    it('clears the add field after a success only', async () => {
      plansRead.mockResolvedValue({ items: [planWith([task('a')])] });
      (addHomePlanTask as jest.Mock)
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce(new PlanApiError(409))
        .mockResolvedValue(aPlan(HOME_A));
      await open();
      const field = screen.getByLabelText(/^Add a task/);
      const add = screen.getByRole('button', { name: /^Add task/ });
      await userEvent.type(field, 'Call the utility');
      await userEvent.click(add);
      expect(await screen.findByRole('alert')).toHaveTextContent('could not save');
      expect(field).toHaveValue('Call the utility');
      expect(add).toHaveFocus();
      await userEvent.click(add);
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('most added tasks'));
      expect(field).toHaveValue('Call the utility');
      await userEvent.click(add);
      await waitFor(() => expect(field).toHaveValue(''));
      expect(field).toHaveFocus();
      expect(addHomePlanTask).toHaveBeenLastCalledWith(aPlan(HOME_A).id, {
        title: 'Call the utility',
      });
    });

    it('shows an official source only as an https link, outside the checkbox label', async () => {
      plansRead.mockResolvedValue({
        items: [
          planWith([
            task('a', { sourceUrl: 'https://example.gov/a' }),
            task('b', { sourceUrl: 'javascript:alert(1)' }),
          ]),
        ],
      });
      await open();
      const links = screen.getAllByRole('link', { name: 'Official source' });
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveAttribute('href', 'https://example.gov/a');
      expect(screen.getByRole('checkbox', { name: 'Task a' })).toBeInTheDocument();
    });
  });
});
