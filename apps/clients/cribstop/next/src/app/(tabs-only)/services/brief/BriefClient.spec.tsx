import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getListing, ListingsApiError } from '@/lib/api/listings';
import { aListingDetail } from '@/test/fixtures';
import { renderWithClient } from '@/test/renderWithClient';
import { toListingDetailView } from '@/lib/api/listings';
import BriefClient from './BriefClient';

jest.mock('@/lib/api/listings', () => ({
  ...jest.requireActual('@/lib/api/listings'),
  getListing: jest.fn(),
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
    mockedGet.mockReset();
  });

  it('asks for a category when none is given', () => {
    mockQuery = '';
    renderWithClient(<BriefClient />);
    expect(screen.getByRole('link', { name: /Roofing/ })).toHaveAttribute(
      'href',
      '/services/brief?category=roofing',
    );
  });

  it('opens with no home and no facts when the link holds no home', async () => {
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    expect(await screen.findByLabelText('Address')).toHaveValue('');
    expect(screen.queryByText('Home facts')).not.toBeInTheDocument();
    expect(screen.getByLabelText('What is the problem?')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Address'), '5 Own Rd');
    expect(mockedGet).not.toHaveBeenCalled();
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

  it('shows a plain message for an unknown home and continues with no home', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockRejectedValue(new ListingsApiError('gone', 'not_found', 404));
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    expect(await screen.findByText('We could not find that home')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue with no home' }));
    expect(mockReplace).toHaveBeenCalledWith(
      '/services/brief?category=plumbing',
      expect.anything(),
    );
  });

  it('shows a retry when the read fails', async () => {
    mockQuery = `category=plumbing&home=${HOME_ID}`;
    mockedGet.mockRejectedValue(new ListingsApiError('down', 'internal_error', 500));
    renderWithClient(<BriefClient />);
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });

  it('treats a malformed id as unknown without a request', async () => {
    mockQuery = 'category=plumbing&home=not-an-id';
    renderWithClient(<BriefClient />);
    expect(await screen.findByText('We could not find that home')).toBeInTheDocument();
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
