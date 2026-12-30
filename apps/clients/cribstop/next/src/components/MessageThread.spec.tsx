import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LeadThread } from '@cribstop/property-contracts';
import MessageThread, { RECORD_NOTICE } from './MessageThread';
import * as api from '@/lib/api/lead-messages';

jest.mock('@/lib/api/lead-messages', () => ({
  fetchThread: jest.fn(),
  sendThreadMessage: jest.fn(),
  endThread: jest.fn(),
}));
const fetchThread = api.fetchThread as jest.Mock;
const sendThreadMessage = api.sendThreadMessage as jest.Mock;
const endThread = api.endThread as jest.Mock;

const message = (n: number, sender: 'buyer' | 'agent', body: string) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  sender,
  body,
  sentAt: '2026-12-01T17:00:00.000Z',
});
const thread = (over: Partial<LeadThread> = {}): LeadThread => ({
  state: 'open',
  messages: [message(1, 'agent', 'Welcome'), message(2, 'buyer', 'Thanks')],
  ...over,
});

function renderThread(side: 'buyer' | 'agent' = 'buyer') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MessageThread side={side} leadId="lead-1" account="a@example.com" />
    </QueryClientProvider>,
  );
}

beforeEach(() => jest.resetAllMocks());

it('shows the thread, who wrote each text, and the record notice', async () => {
  fetchThread.mockResolvedValue(thread());
  renderThread();
  expect(await screen.findByText('Welcome')).toBeInTheDocument();
  expect(screen.getByText(/^Agent ·/)).toBeInTheDocument();
  expect(screen.getByText(/^You ·/)).toBeInTheDocument();
  expect(screen.getByText(RECORD_NOTICE)).toBeInTheDocument();
});

it('shows the empty state', async () => {
  fetchThread.mockResolvedValue(thread({ messages: [] }));
  renderThread();
  expect(await screen.findByText('No messages yet.')).toBeInTheDocument();
});

it('shows an error state with a retry', async () => {
  fetchThread.mockRejectedValueOnce(new Error('x')).mockResolvedValue(thread());
  renderThread();
  fireEvent.click(await screen.findByRole('button', { name: /try again/i }));
  expect(await screen.findByText('Welcome')).toBeInTheDocument();
});

it('keeps the text after a failed send and offers a retry', async () => {
  fetchThread.mockResolvedValue(thread());
  sendThreadMessage.mockRejectedValueOnce(new Error('x')).mockResolvedValue({});
  renderThread();
  const box = await screen.findByLabelText('Your message');
  fireEvent.change(box, { target: { value: 'Is the roof new?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('not sent');
  expect(box).toHaveValue('Is the roof new?');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(box).toHaveValue(''));
  expect(sendThreadMessage).toHaveBeenCalledTimes(2);
  expect(sendThreadMessage).toHaveBeenLastCalledWith('buyer', 'lead-1', 'Is the roof new?');
});

it('does not send a blank text', async () => {
  fetchThread.mockResolvedValue(thread());
  renderThread();
  fireEvent.change(await screen.findByLabelText('Your message'), { target: { value: '   ' } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
});

it('asks for a confirm step before the buyer ends the talk', async () => {
  fetchThread.mockResolvedValue(thread());
  endThread.mockResolvedValue(undefined);
  renderThread();
  fireEvent.click(await screen.findByRole('button', { name: 'End conversation' }));
  expect(endThread).not.toHaveBeenCalled();
  expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'End conversation' }));
  await waitFor(() => expect(endThread).toHaveBeenCalledWith('lead-1'));
});

it('says that the buyer ended it, and gives the agent no composer', async () => {
  fetchThread.mockResolvedValue(thread({ state: 'ended' }));
  renderThread('agent');
  expect(await screen.findByText(/The buyer ended this conversation/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'End conversation' })).not.toBeInTheDocument();
});

it('shows a read only thread without a composer', async () => {
  fetchThread.mockResolvedValue(thread({ state: 'read_only' }));
  renderThread();
  expect(await screen.findByText('This conversation is read only.')).toBeInTheDocument();
  expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
});
