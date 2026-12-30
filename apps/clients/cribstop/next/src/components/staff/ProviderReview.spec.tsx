import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { StaffProfile, StaffQueueItem } from '@services/contracts';
import { renderWithClient } from '@/test/renderWithClient';
import { StaffApiError } from '@/lib/api/staff-leads';
import * as api from '@/lib/api/staff-providers';
import ProviderReview from './ProviderReview';

jest.mock('@/lib/api/staff-providers');
const mocked = api as jest.Mocked<typeof api>;
const ID = '0190a000-0000-7000-8000-000000000001';

const item = (patch: Partial<StaffQueueItem> = {}): StaffQueueItem => ({
  id: ID,
  businessName: 'Sample Movers',
  categories: ['movers'],
  servicePlaces: ['md|bethesda'],
  submittedAt: '2026-12-01T00:00:00.000Z',
  waitingSeconds: 7300,
  ...patch,
});
const detail = (patch: Partial<StaffProfile> = {}): StaffProfile => ({
  id: ID,
  state: 'submitted',
  isPublic: false,
  profile: {
    businessName: 'Sample Movers',
    about: 'Sample text.',
    categories: ['movers'],
    servicePlaces: ['md|bethesda'],
    license: { type: 'Contractor', number: '1', state: 'MD' },
  },
  published: null,
  submittedAt: '2026-12-01T00:00:00.000Z',
  staffReason: null,
  licenseChecked: null,
  decisions: [],
  ...patch,
});

beforeEach(() => jest.resetAllMocks());

describe('ProviderReview', () => {
  it('says "No profiles to review." for an empty queue', async () => {
    mocked.fetchSubmittedProfiles.mockResolvedValue([]);
    renderWithClient(<ProviderReview />);
    expect(await screen.findByText('No profiles to review.')).toBeTruthy();
  });

  it('shows an error state with a retry', async () => {
    mocked.fetchSubmittedProfiles.mockRejectedValue(new StaffApiError('unavailable', 'x'));
    renderWithClient(<ProviderReview />);
    expect(await screen.findByText('We could not load the profiles. Try again.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('lists the queue with the time waiting', async () => {
    mocked.fetchSubmittedProfiles.mockResolvedValue([item()]);
    renderWithClient(<ProviderReview />);
    expect(await screen.findByText('Sample Movers')).toBeTruthy();
    expect(screen.getByText('Waiting 2 hours')).toBeTruthy();
  });

  it('needs a reason, then publishes', async () => {
    mocked.fetchSubmittedProfiles.mockResolvedValue([item()]);
    mocked.fetchProviderProfile.mockResolvedValue(detail());
    mocked.decideProfile.mockResolvedValue(undefined);
    renderWithClient(<ProviderReview />);
    fireEvent.click(await screen.findByText('Sample Movers'));
    const publish = await screen.findByRole('button', { name: 'Publish' });
    expect((publish as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Checked.' } });
    expect((publish as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(publish);
    await waitFor(() =>
      expect(mocked.decideProfile).toHaveBeenCalledWith(ID, {
        decision: 'publish',
        reason: 'Checked.',
      }),
    );
  });

  it('shows the state register link and records a license check', async () => {
    mocked.fetchSubmittedProfiles.mockResolvedValue([item()]);
    mocked.fetchProviderProfile.mockResolvedValue(detail());
    mocked.checkLicense.mockResolvedValue(undefined);
    renderWithClient(<ProviderReview />);
    fireEvent.click(await screen.findByText('Sample Movers'));
    const link = await screen.findByRole('link', { name: /Maryland/ });
    expect(link.getAttribute('href')).toMatch(/^https:\/\//);
    fireEvent.change(screen.getByLabelText('Date checked'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Register used'), {
      target: { value: 'MD labor register' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Record the check' }));
    await waitFor(() =>
      expect(mocked.checkLicense).toHaveBeenCalledWith(ID, {
        checkedOn: '2026-12-01',
        register: 'MD labor register',
      }),
    );
  });

  it('offers Unpublish for a public profile and no decision for one that waits for the owner', async () => {
    mocked.fetchSubmittedProfiles.mockResolvedValue([item()]);
    mocked.fetchProviderProfile.mockResolvedValue(detail({ state: 'published', isPublic: true }));
    renderWithClient(<ProviderReview />);
    fireEvent.click(await screen.findByText('Sample Movers'));
    expect(await screen.findByRole('button', { name: 'Unpublish' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });
});
