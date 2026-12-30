import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import type { BuyerRequest, BuyerRequestStatus } from '@cribstop/property-contracts';
import { renderWithClient } from '@/test/renderWithClient';
import { aListingCardRow, aSuppressedAddressRow } from '@/test/fixtures';
import { getMyRequests } from '@/lib/api/requests';
import { openAuthModal } from '@/lib/auth-modal';
import MyRequestsPage from './page';

jest.mock('@/lib/api/requests', () => ({ getMyRequests: jest.fn() }));
jest.mock('@/lib/auth-modal', () => ({ openAuthModal: jest.fn() }));
let mockUser: { email: string } | null;
jest.mock('@/lib/context', () => ({ useApp: () => ({ user: mockUser }) }));

const read = getMyRequests as jest.Mock;
const AGENT = {
  name: 'Alex Agent',
  licenceNumber: 'MD-123',
  licenceStates: ['MD', 'DC'],
  brokerage: 'Real Broker, LLC' as const,
  email: 'alex@example.com',
};
const aRequest = (overrides: Partial<BuyerRequest> = {}): BuyerRequest => ({
  id: '0190a000-0000-7000-8000-0000000000e1',
  kind: 'tour_request',
  sentAt: '2026-12-01T17:00:00.000Z',
  message: 'Saturday works for me',
  listing: aListingCardRow({ address: '12 Oak St', officeName: 'Oak Realty' }),
  status: 'received',
  unreadMessages: 0,
  agent: null,
  ...overrides,
});
const answer = (results: BuyerRequest[], extra = {}) =>
  read.mockResolvedValue({
    results,
    total: results.length,
    page: 1,
    pageSize: 20,
    pageCount: results.length === 0 ? 0 : 1,
    ...extra,
  });

beforeEach(() => {
  mockUser = { email: 'a@b.co' };
  jest.resetAllMocks();
  window.scrollTo = jest.fn();
});

describe('MyRequestsPage', () => {
  it('asks a signed-out visitor to sign in and reads nothing', async () => {
    mockUser = null;
    renderWithClient(<MyRequestsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(openAuthModal).toHaveBeenCalledWith('login');
    expect(read).not.toHaveBeenCalled();
  });

  it('shows a loading state, then the empty state with a link to search', async () => {
    answer([]);
    renderWithClient(<MyRequestsPage />);
    expect(screen.getByRole('status', { name: 'Loading your requests' })).toBeInTheDocument();
    expect(await screen.findByText('No requests yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Search homes' })).toHaveAttribute(
      'href',
      '/homes-for-sale?type=all',
    );
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('shows an error with a retry that works', async () => {
    read.mockRejectedValueOnce(new Error('down'));
    renderWithClient(<MyRequestsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent("couldn't load your requests");
    answer([aRequest()]);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/12 Oak St/)).toBeInTheDocument();
  });

  it('shows the kind, date, own message, home and attribution', async () => {
    answer([aRequest()]);
    renderWithClient(<MyRequestsPage />);
    const item = await screen.findByRole('listitem');
    expect(item).toHaveTextContent('Tour request · Sent Dec 1, 2026');
    expect(item).toHaveTextContent('Saturday works for me');
    expect(item).toHaveTextContent('Listing courtesy of Oak Realty');
    expect(within(item).getByText('Received')).toBeInTheDocument();
  });

  it.each<[BuyerRequestStatus, string]>([
    ['received', 'Received'],
    ['finding_agent', 'Finding an agent'],
    ['closed', 'Closed'],
  ])('%s never says that an agent accepted', async (status, label) => {
    answer([aRequest({ status })]);
    renderWithClient(<MyRequestsPage />);
    const item = await screen.findByRole('listitem');
    expect(within(item).getByText(label)).toBeInTheDocument();
    expect(item).not.toHaveTextContent(/accepted/i);
  });

  it('shows the agent with the brokerage, the license and the email', async () => {
    answer([aRequest({ status: 'agent_accepted', agent: AGENT })]);
    renderWithClient(<MyRequestsPage />);
    const item = await screen.findByRole('listitem');
    expect(item).toHaveTextContent('This agent accepted your request.');
    expect(within(item).getByText('Real Broker, LLC')).toBeInTheDocument();
    expect(item).toHaveTextContent('License MD-123 · Licensed in MD, DC');
    expect(within(item).getByRole('link', { name: 'alex@example.com' })).toHaveAttribute(
      'href',
      'mailto:alex@example.com',
    );
  });

  it('shows the loading state, not a sign-in prompt, in the server HTML', () => {
    const html = renderToString(<MyRequestsPage />);
    expect(html).toContain('Loading your requests');
    expect(html).not.toContain('Sign in');
  });

  it('says that the contact is unavailable when the agent is absent', async () => {
    answer([aRequest({ status: 'agent_accepted' })]);
    renderWithClient(<MyRequestsPage />);
    expect(await screen.findByText(/We cannot show the contact details/)).toBeInTheDocument();
  });

  it('shows no listing data for a home that is no longer shown', async () => {
    answer([aRequest({ listing: null })]);
    renderWithClient(<MyRequestsPage />);
    const item = await screen.findByRole('listitem');
    expect(item).toHaveTextContent('This listing is no longer shown');
    expect(within(item).queryByRole('link')).toBeNull();
  });

  it('shows only the city for a withheld address', async () => {
    const listing = aSuppressedAddressRow({ city: 'Bethesda', state: 'MD', zip: '20814' });
    answer([aRequest({ listing })]);
    renderWithClient(<MyRequestsPage />);
    const item = await screen.findByRole('listitem');
    expect(within(item).getByText('Bethesda, MD')).toBeInTheDocument();
    expect(item).not.toHaveTextContent('20814');
  });

  it('reads the next page', async () => {
    answer([aRequest()], { total: 21, pageCount: 2 });
    renderWithClient(<MyRequestsPage />);
    await screen.findByRole('listitem');
    await userEvent.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(2, expect.anything()));
  });

  it('never shows the requests of the previous account', async () => {
    answer([aRequest({ message: 'From account A' })]);
    const view = renderWithClient(<MyRequestsPage />);
    await screen.findByText('From account A');
    read.mockReturnValue(new Promise(() => undefined));
    mockUser = { email: 'other@b.co' };
    view.rerender(<MyRequestsPage />);
    expect(screen.queryByText('From account A')).toBeNull();
  });
});

describe('messages link (#1165)', () => {
  it('links an accepted request to its thread and shows the unread count', async () => {
    answer([aRequest({ status: 'agent_accepted', unreadMessages: 2 })]);
    renderWithClient(<MyRequestsPage />);
    const link = await screen.findByRole('link', { name: /Messages/ });
    expect(link).toHaveAttribute('href', '/account/requests/0190a000-0000-7000-8000-0000000000e1');
    expect(link).toHaveTextContent('2 new');
  });

  it('shows no link on a closed request with no agent', async () => {
    answer([aRequest({ status: 'closed' })]);
    renderWithClient(<MyRequestsPage />);
    await screen.findByText('This request is closed.');
    expect(screen.queryByRole('link', { name: /Messages/ })).not.toBeInTheDocument();
  });

  it('shows no link before an agent accepts', async () => {
    answer([aRequest({ status: 'finding_agent' })]);
    renderWithClient(<MyRequestsPage />);
    await screen.findByText('We are looking for an agent for your request.');
    expect(screen.queryByRole('link', { name: /Messages/ })).not.toBeInTheDocument();
  });
});
