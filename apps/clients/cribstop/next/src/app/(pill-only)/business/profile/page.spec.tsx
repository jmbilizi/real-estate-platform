import { screen } from '@testing-library/react';
import type { OwnerProfile } from '@services/contracts';
import { renderWithClient } from '@/test/renderWithClient';
import ProfileForm from '@/components/services/ProfileForm';
import BusinessProfilePage from './page';

const mockUser = { current: null as { email: string } | null };
jest.mock('@/lib/context', () => ({ useApp: () => ({ user: mockUser.current }) }));
jest.mock('@/lib/auth-modal', () => ({ openAuthModal: jest.fn() }));
jest.mock('@/lib/where-suggest', () => ({
  fetchWhereSuggestions: jest.fn().mockResolvedValue({ status: 'ok', suggestions: [] }),
}));

const profile = (patch: Partial<OwnerProfile> = {}): OwnerProfile => ({
  id: '0190a000-0000-7000-8000-000000000001',
  state: 'draft',
  profile: {
    businessName: 'Sample Movers',
    about: 'Sample text.',
    categories: ['movers'],
    servicePlaces: ['md|bethesda'],
  },
  staffReason: null,
  licenseChecked: null,
  isPublic: false,
  submittedAt: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...patch,
});

describe('/business/profile', () => {
  afterEach(() => jest.restoreAllMocks());

  it('asks a signed-out visitor to sign in', async () => {
    mockUser.current = null;
    renderWithClient(<BusinessProfilePage />);
    expect(await screen.findByText('Sign in to make your business profile.')).toBeTruthy();
  });

  it('shows the empty form, the review promise and no unsaved note', () => {
    renderWithClient(<ProfileForm account="a@b.co" initial={null} />);
    expect(screen.getByText('Not started')).toBeTruthy();
    expect(screen.getByText(/A place in the list cannot be bought/)).toBeTruthy();
    expect(screen.queryByText('You have unsaved changes.')).toBeNull();
  });

  it.each([
    ['draft', 'Draft'],
    ['submitted', 'Waiting for staff'],
    ['changes_requested', 'Staff asked for changes'],
    ['published', 'Public'],
    ['unpublished', 'Not public'],
  ] as const)('reads %s in plain words', (state, title) => {
    renderWithClient(
      <ProfileForm account="a@b.co" initial={profile({ state, staffReason: 'Add a license.' })} />,
    );
    expect(screen.getByText(title)).toBeTruthy();
  });

  it('shows the staff reason on a change request and locks the form while staff decide', () => {
    const { unmount } = renderWithClient(
      <ProfileForm
        account="a@b.co"
        initial={profile({ state: 'changes_requested', staffReason: 'Add a license.' })}
      />,
    );
    expect(screen.getByText('Add a license.')).toBeTruthy();
    unmount();
    const locked = renderWithClient(
      <ProfileForm account="a@b.co" initial={profile({ state: 'submitted' })} />,
    );
    expect(locked.container.querySelector('fieldset')?.disabled).toBe(true);
    expect(screen.queryByText('Send to staff')).toBeNull();
  });

  it('shows a decision that staff made while the form was open', () => {
    const view = renderWithClient(
      <ProfileForm account="a@b.co" initial={profile({ state: 'submitted' })} />,
    );
    expect(screen.getByText('Waiting for staff')).toBeTruthy();
    view.rerender(
      <ProfileForm
        account="a@b.co"
        initial={profile({
          state: 'changes_requested',
          staffReason: 'Add a license.',
          updatedAt: '2026-12-02T00:00:00.000Z',
        })}
      />,
    );
    expect(screen.getByText('Add a license.')).toBeTruthy();
    expect(view.container.querySelector('fieldset')?.disabled).toBe(false);
  });
});
