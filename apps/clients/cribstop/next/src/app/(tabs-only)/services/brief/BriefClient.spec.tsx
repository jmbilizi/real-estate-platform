import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getListing, ListingsApiError, searchListings } from '@/lib/api/listings';
import { aListingCardRow, aListingDetail } from '@/test/fixtures';
import { renderWithClient } from '@/test/renderWithClient';
import { toListingDetailView } from '@/lib/api/listings';
import BriefClient from './BriefClient';

jest.mock('@/lib/api/listings', () => ({
  ...jest.requireActual('@/lib/api/listings'),
  getListing: jest.fn(),
  searchListings: jest.fn(),
  getListingsByIds: jest.fn().mockResolvedValue([]),
}));
import { listAllSavedHomes } from '@/lib/api/saved-homes';

jest.mock('@/lib/api/saved-homes', () => ({ listAllSavedHomes: jest.fn().mockResolvedValue([]) }));
jest.mock('@/components/services/SendBrief', () => ({
  __esModule: true,
  default: ({ proId }: { proId: string }) => <div data-testid="send">{proId}</div>,
}));
let mockUser: { email: string } | null = null;
jest.mock('@/lib/context', () => ({
  useApp: () => ({ user: mockUser, sessionLoading: false, savedHomes: [] }),
}));
const mockCopy = jest.fn().mockResolvedValue(true);
jest.mock('@/lib/clipboard', () => ({ copyToClipboard: (t: string) => mockCopy(t) }));

let mockQuery = 'category=plumbing';
const mockReplace = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockQuery),
}));

const HOME_ID = '11111111-1111-4111-8111-111111111111';
const mockedGet = getListing as jest.Mock;

describe('BriefClient', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mockQuery = 'category=plumbing';
    mockUser = null;
    mockedGet.mockReset();
    (searchListings as jest.Mock).mockReset();
  });

  it('asks for a category when none is given', () => {
    mockQuery = '';
    renderWithClient(<BriefClient />);
    expect(screen.getByRole('link', { name: /Roofing/ })).toHaveAttribute(
      'href',
      '/services/brief?category=roofing',
    );
  });

  it('shows the picker with no home, signed out, and lets the visitor continue without one', async () => {
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    expect(
      await screen.findByRole('heading', { name: 'Find a home by address' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/no saved homes yet/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue with no home' }));
    expect(await screen.findByLabelText('Address')).toHaveValue('');
    expect(screen.queryByText('Home facts')).not.toBeInTheDocument();
    expect(screen.getByLabelText('What is the problem?')).toBeInTheDocument();
  });

  it('shows the send panel only when the URL names a professional', async () => {
    const user = userEvent.setup();
    mockQuery = 'category=plumbing&pro=0190a000-0000-7000-8000-0000000000c1';
    renderWithClient(<BriefClient />);
    await user.click(await screen.findByRole('button', { name: 'Continue with no home' }));
    expect(await screen.findByTestId('send')).toHaveTextContent(
      '0190a000-0000-7000-8000-0000000000c1',
    );
  });

  it('shows no send panel without a professional', async () => {
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.click(await screen.findByRole('button', { name: 'Continue with no home' }));
    await screen.findByLabelText('Address');
    expect(screen.queryByTestId('send')).not.toBeInTheDocument();
  });

  it('lists the saved homes of a signed-in visitor and picks one', async () => {
    mockUser = { email: 'a@example.com' };
    (listAllSavedHomes as jest.Mock).mockResolvedValueOnce([{ listing: aListingCardRow() }]);
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.click(await screen.findByRole('button', { name: /100 Test St, Bethesda/ }));
    expect(mockReplace).toHaveBeenCalledWith(
      `/services/brief?category=plumbing&home=${HOME_ID}`,
      expect.anything(),
    );
  });

  it('says so when no listed home matches the address', async () => {
    (searchListings as jest.Mock).mockResolvedValue({ results: [] });
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.type(await screen.findByLabelText('Street address'), '1 Nowhere Rd');
    expect(await screen.findByText(/No listed home matches that address/)).toBeInTheDocument();
  });

  it('finds a home by address', async () => {
    (searchListings as jest.Mock).mockResolvedValue({ results: [aListingCardRow()] });
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.type(await screen.findByLabelText('Street address'), '100 Test');
    const option = await screen.findByRole('button', { name: /100 Test St, Bethesda/ });
    await user.click(option);
    expect(mockReplace).toHaveBeenCalledWith(
      `/services/brief?category=plumbing&home=${HOME_ID}`,
      expect.anything(),
    );
  });

  it('opens with the home from the URL and fills the facts', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockResolvedValue(toListingDetailView(aListingDetail()));
    renderWithClient(<BriefClient />);
    expect(await screen.findByLabelText('Address')).toHaveValue('100 Test St, Bethesda, MD 20814');
    expect(screen.getByRole('textbox', { name: /Year built/ })).toHaveValue('1994');
    expect(screen.getAllByText(/can be wrong or out of date/).length).toBeGreaterThan(0);
  });

  it('keeps a withheld address empty', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockResolvedValue(
      toListingDetailView(
        aListingDetail({ listing: { address: null, latitude: null, longitude: null } }),
      ),
    );
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    const address = await screen.findByLabelText('Address');
    expect(address).toHaveValue('');
    expect(document.body.textContent).not.toMatch(/Test St|20814/);
    await user.type(address, '5 Own Rd');
    expect(screen.getByText(/Address: 5 Own Rd/)).toBeInTheDocument();
  });

  it('shows the picker and a plain message for an unknown home', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockRejectedValue(new ListingsApiError('gone', 'not_found', 404));
    renderWithClient(<BriefClient />);
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not find that home.');
    expect(screen.getByRole('heading', { name: 'Find a home by address' })).toBeInTheDocument();
  });

  it('treats a malformed id as unknown without a request', async () => {
    mockQuery = 'category=plumbing&home=not-an-id';
    renderWithClient(<BriefClient />);
    expect(await screen.findByText(/could not find that home/i)).toBeInTheDocument();
    expect(mockedGet).not.toHaveBeenCalled();
  });

  it('removes a fact, restores it, and copies the brief', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockResolvedValue(toListingDetailView(aListingDetail()));
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await screen.findByLabelText('Address');
    const preview = () => document.getElementById('brief-print')!.textContent ?? '';
    expect(preview()).toContain('Year built: 1994');

    await user.click(screen.getByRole('button', { name: 'Remove Year built' }));
    expect(preview()).not.toContain('Year built');
    await user.click(screen.getByRole('button', { name: 'Add back year built' }));
    expect(preview()).toContain('Year built: 1994');
    expect(preview().indexOf('Home type')).toBeLessThan(preview().indexOf('Year built'));
    expect(preview().indexOf('Year built')).toBeLessThan(preview().indexOf('Floor area'));

    await user.type(screen.getByLabelText('Notes'), 'Slow drain');
    await user.click(screen.getByRole('button', { name: 'Copy brief' }));
    await waitFor(() => expect(mockCopy).toHaveBeenCalled());
    expect(mockCopy.mock.calls[0][0]).toContain('Slow drain');
    expect(await screen.findByText('Copied to your clipboard.')).toBeInTheDocument();
  });

  it('marks an edited fact as typed by the visitor', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockResolvedValue(toListingDetailView(aListingDetail()));
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    const beds = await screen.findByRole('textbox', { name: /Bedrooms/ });
    await user.clear(beds);
    await user.type(beds, '4');
    expect(screen.getByRole('textbox', { name: 'Bedrooms' })).toHaveValue('4');
    expect(within(document.getElementById('brief-print')!).queryByText(/Bedrooms: 3/)).toBeNull();
  });

  it('limits notes to 1,000 characters', async () => {
    mockQuery = 'category=plumbing';
    window.sessionStorage.setItem(
      'cribstop.services-brief.plumbing',
      JSON.stringify({ homeId: 'none', address: '', facts: null, answers: {}, notes: '' }),
    );
    renderWithClient(<BriefClient />);
    expect(await screen.findByLabelText('Notes')).toHaveAttribute('maxlength', '1000');
  });

  it('goes back to the picker on Change home and keeps the answers and notes', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockResolvedValue(toListingDetailView(aListingDetail()));
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.type(await screen.findByLabelText('Notes'), 'Slow drain');
    mockReplace.mockImplementationOnce(() => {
      mockQuery = 'category=plumbing';
    });
    await user.click(screen.getByRole('button', { name: 'Change home' }));
    expect(mockReplace).toHaveBeenCalledWith(
      '/services/brief?category=plumbing',
      expect.anything(),
    );
    expect(
      await screen.findByRole('heading', { name: 'Find a home by address' }),
    ).toBeInTheDocument();
    expect(window.sessionStorage.getItem('cribstop.services-brief.plumbing')).toContain(
      'Slow drain',
    );
  });

  it('shows a retry when the read fails', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockRejectedValue(new ListingsApiError('down', 'internal_error', 500));
    renderWithClient(<BriefClient />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('clears the draft and the home on Start over', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockResolvedValue(toListingDetailView(aListingDetail()));
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await screen.findByLabelText('Address');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(mockReplace).toHaveBeenCalledWith(
      '/services/brief?category=plumbing',
      expect.anything(),
    );
    expect(window.sessionStorage.getItem('cribstop.services-brief.plumbing')).toContain(
      '"homeId":null',
    );
  });

  it('keeps the visitor edits from a restored session', async () => {
    mockQuery = 'category=plumbing';
    window.sessionStorage.setItem(
      'cribstop.services-brief.plumbing',
      JSON.stringify({
        homeId: HOME_ID,
        address: '9 Typed Ln',
        facts: [{ key: 'beds', label: 'Bedrooms', value: '9', fromListing: false }],
        answers: { problem: 'Leak' },
        notes: 'kept',
      }),
    );
    mockedGet.mockResolvedValue(toListingDetailView(aListingDetail()));
    renderWithClient(<BriefClient />);
    expect(await screen.findByLabelText('Address')).toHaveValue('9 Typed Ln');
    expect(screen.getByRole('textbox', { name: 'Bedrooms' })).toHaveValue('9');
    expect(screen.getByLabelText('Notes')).toHaveValue('kept');
  });

  it('says so when the copy fails and offers print', async () => {
    mockCopy.mockResolvedValueOnce(false);
    window.sessionStorage.setItem(
      'cribstop.services-brief.plumbing',
      JSON.stringify({ homeId: 'none', address: '', facts: null, answers: {}, notes: '' }),
    );
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.click(await screen.findByRole('button', { name: 'Copy brief' }));
    expect(await screen.findByText(/Copy did not work/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print brief' })).toBeInTheDocument();
  });
});
