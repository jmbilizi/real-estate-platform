import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SearchBarConnect from './SearchBarConnect';

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const suggestions = [
  { kind: 'city', name: 'Alexandria', city: 'Alexandria', state: 'VA' },
  { kind: 'neighborhood', name: 'Del Ray', city: 'Alexandria', state: 'VA' },
  { kind: 'zip', name: '22301', city: 'Alexandria', state: 'VA', zip: '22301' },
];

afterEach(() => {
  jest.restoreAllMocks();
  push.mockReset();
});

describe('SearchBarConnect (#1076)', () => {
  it('suggests cities and neighborhoods, drops ZIPs, and opens a pick with the keyboard', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ suggestions }),
    })) as never;
    const user = userEvent.setup();
    render(<SearchBarConnect />);
    await user.type(screen.getByRole('combobox', { name: 'Find a place' }), 'alex');
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(push).toHaveBeenCalledWith('/connect/alexandria-va/del-ray-neighborhood');
  });

  it('opens a pick by click', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ suggestions }),
    })) as never;
    const user = userEvent.setup();
    render(<SearchBarConnect />);
    await user.type(screen.getByRole('combobox'), 'alex');
    await user.click(await screen.findByRole('option', { name: /Alexandria, VA/ }));
    expect(push).toHaveBeenCalledWith('/connect/alexandria-va');
  });

  it('says so when nothing matches', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ suggestions: [] }),
    })) as never;
    const user = userEvent.setup();
    render(<SearchBarConnect />);
    await user.type(screen.getByRole('combobox'), 'zzzz');
    await waitFor(() => expect(screen.getAllByText(/No place found/).length).toBeGreaterThan(0));
  });

  it('says so when the suggestions could not load', async () => {
    global.fetch = jest.fn(async () => ({ ok: false })) as never;
    const user = userEvent.setup();
    render(<SearchBarConnect />);
    await user.type(screen.getByRole('combobox'), 'alex');
    await waitFor(() =>
      expect(screen.getAllByText(/Places could not load/).length).toBeGreaterThan(0),
    );
  });

  it('asks for a pick when Enter is pressed with several places and none highlighted', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ suggestions }),
    })) as never;
    const user = userEvent.setup();
    render(<SearchBarConnect />);
    await user.type(screen.getByRole('combobox'), 'alex');
    await screen.findAllByRole('option');
    await user.keyboard('{Enter}');
    expect(push).not.toHaveBeenCalled();
    expect(
      screen.getAllByText('Pick a place from the list, then press Enter.').length,
    ).toBeGreaterThan(0);
  });
});
