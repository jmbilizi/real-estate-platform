import { render, screen } from '@testing-library/react';
import { loadProfessional } from '@/lib/api/services-server';
import ProfessionalPage, { generateMetadata } from './page';

jest.mock('@/lib/api/services-server');
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
jest.mock('next/navigation', () => ({ notFound: () => mockNotFound() }));

const mocked = loadProfessional as jest.Mock;
const ID = '3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5b';
const params = Promise.resolve({ id: ID });

const base = {
  id: ID,
  businessName: 'Sample Movers',
  about: 'Sample text about the work.',
  categories: ['movers', 'cleaning'],
  servicePlaces: ['md/rockville'],
  licenseChecked: null,
};

async function show() {
  render(await ProfessionalPage({ params }));
}

describe('ProfessionalPage', () => {
  beforeEach(() => mocked.mockReset());

  it('shows the published fields and a brief link for each category', async () => {
    mocked.mockResolvedValue({ status: 'ready', profile: base });
    await show();
    expect(screen.getByRole('heading', { level: 1, name: 'Sample Movers' })).toBeInTheDocument();
    expect(screen.getByText('Sample text about the work.')).toBeInTheDocument();
    const movers = screen.getByRole('link', { name: 'Send a home brief for movers' });
    const cleaning = screen.getByRole('link', { name: 'Send a home brief for cleaning' });
    expect(movers).toHaveAttribute('href', `/services/brief?category=movers&pro=${ID}`);
    expect(cleaning).toHaveAttribute('href', `/services/brief?category=cleaning&pro=${ID}`);
  });

  it('shows the check date only when staff recorded one', async () => {
    mocked.mockResolvedValue({ status: 'ready', profile: base });
    await show();
    expect(screen.queryByText(/Checked by Cribstop staff/)).not.toBeInTheDocument();
  });

  it('shows the check date and register when recorded', async () => {
    mocked.mockResolvedValue({
      status: 'ready',
      profile: {
        ...base,
        license: { type: 'Home improvement', number: '123', state: 'MD' },
        licenseChecked: { checkedOn: '2026-12-01', register: 'Sample register' },
      },
    });
    await show();
    expect(screen.getByText(/December 1, 2026 against Sample register/)).toBeInTheDocument();
    expect(screen.getByText('Home improvement, No. 123, MD')).toBeInTheDocument();
  });

  it('shows no rating, count, response time or praise word', async () => {
    mocked.mockResolvedValue({ status: 'ready', profile: base });
    await show();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/\b(rating|reviews?|stars?|response|verified|insured|best|top)\b/i);
    expect(text).not.toMatch(/\d+ jobs?/i);
  });

  it('gives 404 for an unpublished profile', async () => {
    mocked.mockResolvedValue({ status: 'not-found' });
    await expect(ProfessionalPage({ params })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('says plainly when the read failed', async () => {
    mocked.mockResolvedValue({ status: 'error' });
    await show();
    expect(screen.getByText('We could not load this page')).toBeInTheDocument();
  });

  it('is indexable when ready and not indexable otherwise', async () => {
    mocked.mockResolvedValue({ status: 'ready', profile: base });
    expect((await generateMetadata({ params })).robots).toBeUndefined();
    mocked.mockResolvedValue({ status: 'error' });
    expect((await generateMetadata({ params })).robots).toEqual({ index: false });
  });
});
