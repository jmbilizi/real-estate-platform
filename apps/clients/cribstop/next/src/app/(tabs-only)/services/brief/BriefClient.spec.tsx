import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithClient } from '@/test/renderWithClient';
import BriefClient from './BriefClient';

const mockCopy = jest.fn().mockResolvedValue(true);
jest.mock('@/lib/clipboard', () => ({ copyToClipboard: (t: string) => mockCopy(t) }));

let mockQuery = 'category=plumbing';
const mockReplace = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockQuery),
}));

const KEY = 'cribstop.services-brief.plumbing';
const preview = () => document.getElementById('brief-print')!.textContent ?? '';

describe('BriefClient', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mockQuery = 'category=plumbing';
    mockCopy.mockClear();
    mockReplace.mockClear();
  });

  it('asks for a category when none is given', () => {
    mockQuery = '';
    renderWithClient(<BriefClient />);
    expect(screen.getByRole('link', { name: /Roofing/ })).toHaveAttribute(
      'href',
      '/services/brief?category=roofing',
    );
  });

  it('works signed out: a typed address and answers appear in the brief', async () => {
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.type(await screen.findByLabelText('Address'), '5 Own Rd');
    await user.type(screen.getByLabelText('What is the problem?'), 'Slow drain');
    expect(preview()).toContain('Address: 5 Own Rd');
    expect(preview()).toContain('Slow drain');
  });

  it('copies the brief', async () => {
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.type(await screen.findByLabelText('Notes'), 'Slow drain');
    await user.click(screen.getByRole('button', { name: 'Copy brief' }));
    await waitFor(() => expect(mockCopy).toHaveBeenCalled());
    expect(mockCopy.mock.calls[0][0]).toContain('Slow drain');
    expect(await screen.findByText('Copied to your clipboard.')).toBeInTheDocument();
  });

  it('says so when the copy fails and offers print', async () => {
    mockCopy.mockResolvedValueOnce(false);
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.click(await screen.findByRole('button', { name: 'Copy brief' }));
    expect(await screen.findByText(/Copy did not work/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print brief' })).toBeInTheDocument();
  });

  it('limits notes to 1,000 characters', async () => {
    renderWithClient(<BriefClient />);
    expect(await screen.findByLabelText('Notes')).toHaveAttribute('maxlength', '1000');
  });

  it('keeps the draft from a restored session', async () => {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ address: '9 Typed Ln', answers: { problem: 'Leak' }, notes: 'kept' }),
    );
    renderWithClient(<BriefClient />);
    expect(await screen.findByLabelText('Address')).toHaveValue('9 Typed Ln');
    expect(screen.getByLabelText('Notes')).toHaveValue('kept');
    expect(preview()).toContain('Leak');
  });

  it('clears the draft on Start over', async () => {
    const user = userEvent.setup();
    renderWithClient(<BriefClient />);
    await user.type(await screen.findByLabelText('Notes'), 'gone');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByLabelText('Notes')).toHaveValue('');
    expect(window.sessionStorage.getItem(KEY)).toContain('"notes":""');
    expect(mockReplace).toHaveBeenCalledWith(
      '/services/brief?category=plumbing',
      expect.anything(),
    );
  });
});
