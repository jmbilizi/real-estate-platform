import { fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { makeTestQueryClient, renderWithClient } from '@/test/renderWithClient';
import { renderToString } from 'react-dom/server';
import { maxReachablePage, PAGE_SIZE_DEFAULT } from '@cribstop/property-contracts';
import { ListingsApiError, searchListings } from '@/lib/api/listings';
import { PARCEL_INTERLOCK_HINT } from '@/lib/store/types';
import { aListingCardRow } from '@/test/fixtures';
import SearchExperience from './SearchExperience';

/**
 * What this suite exists to stop.
 *
 * Next does not remount a route segment when only its search parameters change — the router cache
 * key excludes them by design — so `router.push('/search?q=…')` from the search bar hands this same
 * component instance a new `initialQuery` prop and runs no `useState` initialiser again. When only
 * the location was re-seeded from that prop, searching a new city moved the search bar and the map
 * while the grid, the result count and the request all stayed on the previous city, indefinitely.
 *
 * These tests therefore assert on **what was requested**, not on what was drawn: the bug's signature
 * was the absence of a second request, which no rendering assertion can see.
 */

jest.mock('@/lib/api/listings', () => ({
  searchListings: jest.fn(),
  getListingsMeta: jest.fn(),
  getZipGroups: jest.fn(() => Promise.resolve({ groups: [], total: 0, listingTotal: 0 })),
  getBrokerGroups: jest.fn(() => Promise.resolve({ groups: [], total: 0, listingTotal: 0 })),
  // Carries `code` and `status` like the real one. A bare `class extends Error {}` was enough while
  // nothing branched on the code, but `useListingSearch` now reports it so the UI can tell a
  // deterministic failure (a page past the result window, #65) from a retryable one — a mock
  // without it would make every error look retryable and the branch untestable.
  ListingsApiError: class extends Error {
    constructor(
      message: string,
      readonly code: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));

// Neither the map nor the search bar is what these tests are about, and both pull in leaflet, the
// geocode calls and shared app state.
jest.mock('@/components/ListingsMap', () => ({
  __esModule: true,
  default: () => <div data-testid="map" />,
}));

jest.mock('@/components/CompactSearchBar', () => ({
  __esModule: true,
  default: () => <div data-testid="search-bar" />,
}));

// Error surfacing goes through the redux-backed toast; these tests never fail a request.
jest.mock('@/lib/useToast', () => ({ useToast: () => ({ toast: jest.fn() }) }));

/*
 * The mocked app context must hand back the **same function identities** on every render, because
 * the real one does: every setter in `lib/context` is wrapped in `useCallback`, and the value object
 * is memoised.
 *
 * A mock that builds `jest.fn()`s inline returns fresh identities per render, which is not a
 * cosmetic infidelity — the re-seeding effect below depends on `setSearchLocation` and
 * `setSearchSuggestion`, so unstable identities re-run it after every render, and it sets a freshly
 * parsed `filters` object each time. That is an unbreakable render → effect → setState loop: this
 * file ran for over 400 seconds without finishing before the identities were hoisted. The stable
 * mock is the faithful one, and the infinite loop was the mock's, not the component's.
 */
// `mock`-prefixed so `jest.mock`'s hoisted factory is allowed to close over it.
const mockAppContext = {
  savedHomes: [],
  savedPropertyIds: new Set<string>(),
  setSearchLocation: jest.fn(),
  setSearchSuggestion: jest.fn(),
  setSearchListingType: jest.fn(),
  toggleSave: jest.fn(),
  isSaved: () => false,
};

jest.mock('@/lib/context', () => ({
  useApp: () => mockAppContext,
}));

const mockTrackEvent = jest.fn();
jest.mock('@/lib/analytics', () => ({
  ...jest.requireActual('@/lib/analytics'),
  trackEvent: (...args: unknown[]) => mockTrackEvent(...args),
}));

const mockedSearchListings = searchListings as jest.Mock;

const envelope = () => ({
  results: [],
  total: 0,
  page: 1,
  pageSize: 20,
  pageCount: 1,
  appliedFilters: {},
});

/**
 * Every `searchListings` call's query, in order.
 *
 * `searchListings(query, signal)` carries paging *inside* the query object — `useListingSearch`
 * calls it as `searchListings({ ...filters, page, pageSize }, signal)` — so the page is read off
 * argument 0, never a second positional argument.
 */
const requestedQueries = () =>
  mockedSearchListings.mock.calls.map((call) => (call[0] as { query?: string })?.query);

/** The page requested by the most recent `searchListings` call. */
const lastRequestedPage = () =>
  (mockedSearchListings.mock.calls.at(-1)?.[0] as { page?: number } | undefined)?.page;

beforeEach(() => {
  mockedSearchListings.mockResolvedValue(envelope());
  // The map's geocode goes through `fetch` directly; jsdom has none. Answering "no match" keeps the
  // map uncentred, which is irrelevant here and never throws.
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [] }) as never;
  window.history.replaceState(null, '', '/search?q=Alexandria');
});

afterEach(() => {
  mockedSearchListings.mockReset();
  (global.fetch as jest.Mock).mockReset();
});

describe('SearchExperience server HTML (#841)', () => {
  it('holds a link for each server-fetched card and does not fetch again', async () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      aListingCardRow({
        id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
        propertyPath: `/property/home-${i}/11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
      }),
    );
    const html = renderToString(
      <QueryClientProvider client={makeTestQueryClient()}>
        <SearchExperience
          initialQuery=""
          initialResults={{ ...envelope(), results: rows, total: 20 } as never}
        />
      </QueryClientProvider>,
    );
    const links = new Set(html.match(/href="\/property\/[^"]+"/g));
    expect(links.size).toBe(20);
    expect(html).not.toContain('animate-pulse');
    expect(html).toContain(rows[0].officeName);

    renderWithClient(
      <SearchExperience
        initialQuery=""
        initialResults={{ ...envelope(), results: rows, total: 20 } as never}
      />,
    );
    await waitFor(() => expect(screen.getAllByRole('link').length).toBeGreaterThan(0));
    expect(mockedSearchListings).not.toHaveBeenCalled();
  });
});

describe('SearchExperience follows the URL it is given', () => {
  it('searches the new city when handed a different query', async () => {
    const { rerender } = renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(requestedQueries()).toContain('Alexandria'));

    rerender(<SearchExperience initialQuery="q=Washington%2C+DC" />);

    await waitFor(() => expect(requestedQueries()).toContain('Washington, DC'));
  });

  it('geocodes a place but not a street name, so the map fits the results (#1070)', async () => {
    const geocoded = () =>
      (global.fetch as jest.Mock).mock.calls.filter(([url]) =>
        String(url).includes('/api/geocode'),
      );
    const { rerender } = renderWithClient(<SearchExperience initialQuery="q=Main+St" />);
    await waitFor(() => expect(requestedQueries()).toContain('Main St'));
    expect(geocoded()).toHaveLength(0);

    rerender(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(geocoded().length).toBeGreaterThan(0));
  });

  it('returns to page 1 when the new query carries no page', async () => {
    const { rerender } = renderWithClient(<SearchExperience initialQuery="q=Alexandria&page=3" />);
    await waitFor(() => expect(lastRequestedPage()).toBe(3));

    rerender(<SearchExperience initialQuery="q=Washington%2C+DC" />);

    await waitFor(() => expect(lastRequestedPage()).toBe(1));
  });

  it('does not re-request when the same query is handed back', async () => {
    const { rerender } = renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalledTimes(1));

    rerender(<SearchExperience initialQuery="q=Alexandria" />);

    // Re-seeding builds a new filters object every time; the search must key on its *value*, or
    // every parent re-render costs a round trip.
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalledTimes(1));
  });

  /**
   * The search bar's own "What" state (#243) must match what the results page is actually
   * applying, or a shared/bookmarked `?type=rent` link shows "All listings" in the bar and a
   * resubmission from it silently drops the listing type back to "all".
   */
  it('seeds the search bar listing type from the URL, including on a later re-seed', async () => {
    mockAppContext.setSearchListingType.mockClear();
    const { rerender } = renderWithClient(
      <SearchExperience initialQuery="q=Alexandria&type=rent" />,
    );

    await waitFor(() => expect(mockAppContext.setSearchListingType).toHaveBeenCalledWith('rent'));

    rerender(<SearchExperience initialQuery="q=Alexandria" />);

    await waitFor(() => expect(mockAppContext.setSearchListingType).toHaveBeenCalledWith('all'));
  });
});

/**
 * The API bounds paging depth (#65): a request whose offset exceeds `MAX_RESULT_OFFSET` is a 400.
 * `pageCount` is deliberately NOT clamped to that window server-side — it is derived from the exact
 * `total` — so the pager has to do the clamping, or the shipped UI renders a "last page" button
 * that fails when clicked. That is invisible against the seeded dataset and guaranteed once a real
 * IDX feed is behind the endpoint.
 */
describe('SearchExperience never offers a page the API will refuse', () => {
  const LAST_REACHABLE = maxReachablePage(PAGE_SIZE_DEFAULT);

  // The pager renders only alongside results, so every envelope here carries a row. One is enough
  // — these tests are about which page buttons exist, not about the grid.
  const withResults = (total: number, pageCount: number) => ({
    ...envelope(),
    results: [aListingCardRow()],
    total,
    pageCount,
  });

  /** A result set far larger than the window: 200,000 rows is 10,000 pages at the default size. */
  const hugeEnvelope = withResults(200_000, 10_000);

  const pageButtonLabels = () =>
    screen
      .getAllByRole('navigation', { name: 'Pagination' })
      .flatMap((nav) => [...nav.querySelectorAll('a, button')])
      .filter((button) => !button.getAttribute('aria-label')?.startsWith('Open filters'))
      .map((button) => button.textContent?.trim())
      .filter((label) => label !== undefined && /^\d+$/.test(label));

  it('caps the highest offered page at the deepest reachable one, not at pageCount', async () => {
    mockedSearchListings.mockResolvedValue(hugeEnvelope);

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    await waitFor(() => expect(pageButtonLabels()).toContain(String(LAST_REACHABLE)));
    expect(pageButtonLabels()).not.toContain('10000');
    for (const label of pageButtonLabels()) {
      expect(Number(label)).toBeLessThanOrEqual(LAST_REACHABLE);
    }
  });

  it('disables Next on the deepest reachable page rather than stepping past the window', async () => {
    mockedSearchListings.mockResolvedValue(hugeEnvelope);

    renderWithClient(<SearchExperience initialQuery={`q=Alexandria&page=${LAST_REACHABLE}`} />);

    await waitFor(() => expect(lastRequestedPage()).toBe(LAST_REACHABLE));
    expect(await screen.findByLabelText('Next page')).toBeDisabled();
  });

  /**
   * #347 follow-up, revised for #368's wider window: `total` can still clear `MAX_RESULT_OFFSET`
   * for an unfiltered, nationwide browse, and the headline count and the pager must not disagree
   * silently when it does. These three tests lock in the fix: an uncapped pager shows no note, a
   * capped one names the gap (matching how Zillow/Redfin handle the same depth cap), and a filter
   * narrowing the result set updates both together.
   */
  it('shows no capped-results note when the pager is not clamped', async () => {
    mockedSearchListings.mockResolvedValue(withResults(300, 15));

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    await waitFor(() => expect(pageButtonLabels()).toContain('15'));
    expect(screen.queryByText(/Narrow your filters or zoom the map/)).not.toBeInTheDocument();
  });

  it('names the reachable count once the pager is clamped', async () => {
    // 50,000 rows at the default page size is 2,500 pages — well past the 501-page reachable
    // window (#368).
    mockedSearchListings.mockResolvedValue(withResults(50_000, 2500));

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    await waitFor(() => expect(pageButtonLabels()).toContain(String(LAST_REACHABLE)));
    expect(
      screen.getByText(
        'Showing the first 10,020 of 50,000 homes. Narrow your filters or zoom the map to see more.',
      ),
    ).toBeInTheDocument();
  });

  it('names the reachable count off the page size the API applied, not a hardcoded 10,020', async () => {
    // pageSize=15 does not evenly divide MAX_RESULT_OFFSET (10,000): maxReachablePage(15) is 667,
    // so the true last reachable row is 667 * 15 = 10,005, not 10,000 + 15 = 10,015.
    mockedSearchListings.mockResolvedValue({
      ...withResults(50_000, 3334),
      pageSize: 15,
    });

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    await waitFor(() => expect(pageButtonLabels()).toContain(String(maxReachablePage(15))));
    expect(
      screen.getByText(
        'Showing the first 10,005 of 50,000 homes. Narrow your filters or zoom the map to see more.',
      ),
    ).toBeInTheDocument();
  });

  it('updates the pager and the note together once a filter narrows the result set', async () => {
    mockedSearchListings.mockResolvedValue(withResults(50_000, 2500));
    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(pageButtonLabels()).toContain(String(LAST_REACHABLE)));
    expect(screen.getByText(/Narrow your filters or zoom the map/)).toBeInTheDocument();

    mockedSearchListings.mockResolvedValue(withResults(60, 3));
    fireEvent.click(screen.getByLabelText(/^Open filters/));
    fireEvent.click(screen.getByLabelText('More bedrooms'));
    fireEvent.click(screen.getByRole('button', { name: /^Show (homes|[\d,]+ home)/ }));

    await waitFor(() => expect(pageButtonLabels()).toEqual(['1', '2', '3']));
    expect(screen.queryByText(/Narrow your filters or zoom the map/)).not.toBeInTheDocument();
  });

  it('clamps against the page size the API applied, not an assumed one', async () => {
    // The limit is on the offset, so the deepest reachable page moves with page size. A response
    // that says `pageSize: 100` means page 11 is the last reachable one, whatever the request's
    // default happens to be.
    mockedSearchListings.mockResolvedValue({ ...withResults(200_000, 2_000), pageSize: 100 });

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    await waitFor(() => expect(pageButtonLabels()).toContain(String(maxReachablePage(100))));
    for (const label of pageButtonLabels()) {
      expect(Number(label)).toBeLessThanOrEqual(maxReachablePage(100));
    }
  });

  it('offers a way back to page 1 — not a retry that cannot succeed — when the URL asks past the window', async () => {
    // Reachable by hand-editing `?page=`, an old bookmark, or a link minted before the bound
    // existed. The pager lives in the results branch, so without this the user has no in-page
    // route back at all.
    mockedSearchListings.mockRejectedValue(
      new ListingsApiError(
        'That is further than search results go.',
        'result_window_exceeded',
        400,
      ),
    );

    renderWithClient(<SearchExperience initialQuery="q=Alexandria&page=200" />);

    const action = await screen.findByRole('button', { name: 'Back to the first page' });
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

    mockedSearchListings.mockResolvedValue(withResults(60, 3));
    fireEvent.click(action);

    await waitFor(() => expect(lastRequestedPage()).toBe(1));
  });

  it('still offers a retry for an ordinary failure', async () => {
    mockedSearchListings.mockRejectedValue(
      new ListingsApiError('We could not load listings just now.', 'internal_error', 500),
    );

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('still offers every page when the result set fits inside the window', async () => {
    // The clamp must not cost a shopper any page they could actually reach — it is a ceiling, not
    // a shortening of ordinary result sets.
    mockedSearchListings.mockResolvedValue(withResults(60, 3));

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    await waitFor(() => expect(pageButtonLabels()).toContain('3'));
    expect(pageButtonLabels()).toEqual(['1', '2', '3']);
  });
});

/**
 * What this suite exists to stop (#77).
 *
 * The filter modal collected a full Zillow-shaped filter set and threw every value away: its
 * `onShow` callback was wired to the parent's `onClose`, a `() => void`. The modal closed, the URL
 * did not change, no new request went out, and the user was left believing the results in front of
 * them had been narrowed. A control that pretends to filter is worse than no control.
 *
 * These tests assert on the two things that are true of a filter that really filters — **the URL
 * changed** and **the request changed** — rather than on what the modal drew, because the drawing
 * was never the broken part.
 */
describe('the filter modal actually filters', () => {
  const openFilters = () => fireEvent.click(screen.getByLabelText(/^Open filters/));
  const showHomes = () =>
    fireEvent.click(screen.getByRole('button', { name: /^Show (homes|[\d,]+ home)/ }));

  /** The filters carried by the most recent `searchListings` call. */
  const lastRequest = () =>
    mockedSearchListings.mock.calls.at(-1)?.[0] as Record<string, unknown> | undefined;

  const currentParams = () => new URLSearchParams(window.location.search);

  it('puts an applied filter in the URL and in the request', async () => {
    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

    openFilters();
    fireEvent.click(screen.getByLabelText('More bedrooms'));
    fireEvent.click(screen.getByRole('button', { name: 'Pool' }));
    showHomes();

    // The URL is the shareable, refreshable source of truth — state alone is not a filtered search
    // anyone can link to or come back to.
    expect(currentParams().get('beds')).toBe('1');
    expect(currentParams().getAll('amenities')).toEqual(['Pool']);
    expect(currentParams().get('q')).toBe('Alexandria');

    await waitFor(() => expect(lastRequest()).toMatchObject({ beds: 1, amenities: ['Pool'] }));
  });

  it('survives a reload of the URL it wrote', async () => {
    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

    openFilters();
    fireEvent.click(screen.getByLabelText('More bedrooms'));
    showHomes();

    const shared = window.location.search;
    mockedSearchListings.mockClear();

    // Exactly what a refresh, a bookmark or a pasted link does: the page is built from the URL.
    renderWithClient(<SearchExperience initialQuery={shared.replace(/^\?/, '')} />);

    await waitFor(() => expect(lastRequest()).toMatchObject({ beds: 1 }));
  });

  it('returns to page 1, because a filtered result set has no page 3 of the old one', async () => {
    renderWithClient(<SearchExperience initialQuery="q=Alexandria&page=3" />);
    await waitFor(() => expect(lastRequestedPage()).toBe(3));

    openFilters();
    fireEvent.click(screen.getByLabelText('More bedrooms'));
    showHomes();

    // Left on page 3, a narrowed search lands past the end of its own results — an empty page at
    // best, and a `result_window_exceeded` 400 once paging depth is bounded (#65).
    await waitFor(() => expect(lastRequestedPage()).toBe(1));
    expect(currentParams().has('page')).toBe(false);
  });

  it('shows what is applied when it is reopened', async () => {
    // The modal used to keep its own state and was never handed the applied filters, so reopening
    // it showed defaults while the badge beside the button said three filters were active.
    renderWithClient(
      <SearchExperience initialQuery="q=Alexandria&beds=3&propertyType=Condo&maxPrice=500000" />,
    );
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

    openFilters();

    expect(screen.getByText('3+')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Condo/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Price')).toHaveValue('500000');
  });

  /**
   * The max-price control (#243): a "−"/"+" stepper flanking a typable input, max-only — people
   * search for what they can afford at most, never a minimum.
   */
  describe('the max-price control', () => {
    const maxPriceInput = () => screen.getByLabelText('Price') as HTMLInputElement;
    const stepUp = () => fireEvent.click(screen.getByLabelText('Increase maximum price'));
    const stepDown = () => fireEvent.click(screen.getByLabelText('Decrease maximum price'));

    it('steps up from no max by the 25,000 rung', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      stepUp();

      expect(maxPriceInput()).toHaveValue('25000');
    });

    it('steps down by 25,000 from an applied value', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria&maxPrice=100000" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      stepDown();

      expect(maxPriceInput()).toHaveValue('75000');
    });

    it('never steps below zero, and treats zero as no max rather than a filter', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria&maxPrice=10000" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      stepDown(); // 10000 -> 0, clamped, read as "no max"

      expect(maxPriceInput()).toHaveValue('');

      stepDown(); // already at "no max" — must not go negative
      expect(maxPriceInput()).toHaveValue('');

      showHomes();
      expect(currentParams().has('maxPrice')).toBe(false);
    });

    it('clears to no max when the field is emptied and committed', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria&maxPrice=500000" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      fireEvent.change(maxPriceInput(), { target: { value: '' } });
      fireEvent.blur(maxPriceInput());
      showHomes();

      expect(currentParams().has('maxPrice')).toBe(false);
      await waitFor(() => expect(lastRequest()?.maxPrice).toBeUndefined());
    });

    it('accepts a typed value, stripping currency formatting, and commits on blur', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      fireEvent.change(maxPriceInput(), { target: { value: '$450,000' } });
      expect(maxPriceInput()).toHaveValue('450000');
      fireEvent.blur(maxPriceInput());
      showHomes();

      expect(currentParams().get('maxPrice')).toBe('450000');
    });

    it('flags junk input with an error and never applies it', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      fireEvent.change(maxPriceInput(), { target: { value: '450k' } });

      expect(maxPriceInput()).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText(/Enter a whole number/)).toBeInTheDocument();

      fireEvent.blur(maxPriceInput());
      showHomes();

      expect(currentParams().has('maxPrice')).toBe(false);
    });

    it('steps from a typed, uncommitted value rather than the last applied one', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria&maxPrice=100000" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      // Off the 25,000 grid, and never blurred/committed.
      fireEvent.change(maxPriceInput(), { target: { value: '460000' } });
      stepUp();

      // Steps by exactly 25,000 from the typed value, not from the applied 100000.
      expect(maxPriceInput()).toHaveValue('485000');
    });
  });

  it('clears a filter it no longer wants instead of leaving it in the URL', async () => {
    renderWithClient(<SearchExperience initialQuery="q=Alexandria&beds=3" />);
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

    openFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    showHomes();

    expect(currentParams().has('beds')).toBe(false);
    // Clearing filters does not throw away the place the user searched for.
    expect(currentParams().get('q')).toBe('Alexandria');
    await waitFor(() => expect(lastRequest()).toMatchObject({ query: 'Alexandria' }));
    expect(lastRequest()?.beds).toBeUndefined();
  });

  it('re-seeds from what is applied on every open, not once at page mount', async () => {
    // `if (!isOpen) return null` does not unmount a fiber, so a draft seeded by a `useState`
    // initialiser behind such a flag is seeded once and never re-synced. Abandoned edits then
    // survive in the dialog and get applied on the next Show — a filter the user cancelled.
    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

    openFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Pool' }));
    fireEvent.click(screen.getByLabelText('Close filters'));

    openFilters();

    expect(screen.getByRole('button', { name: 'Pool' })).toHaveAttribute('aria-pressed', 'false');
    showHomes();
    expect(currentParams().has('amenities')).toBe(false);
  });

  it('steps down from a half-step bath count without skipping a whole bathroom', async () => {
    // `?baths=2.5` is a legitimate contract value — `baths_display` is `full + 0.5 * half`. A
    // stepper keyed on an index into a rung list truncated it to 2 and then stepped to 1.
    renderWithClient(<SearchExperience initialQuery="q=Alexandria&baths=2.5" />);
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

    openFilters();
    expect(screen.getByText('2.5+')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Fewer bathrooms'));

    expect(screen.getByText('2+')).toBeInTheDocument();
  });

  it('never leaves a zero-valued filter narrowing the results invisibly', async () => {
    // `minSqft=0` is not a no-op: `v.sqft >= 0` excludes every parcel, whose `sqft` is NULL. Read
    // as absent it can neither narrow the results nor hide from the badge and the Clear control.
    renderWithClient(<SearchExperience initialQuery="q=Alexandria&minSqft=0&beds=0" />);

    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());
    expect(lastRequest()?.minSqft).toBeUndefined();
    expect(lastRequest()?.beds).toBeUndefined();

    openFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Pool' }));
    showHomes();

    expect(currentParams().has('minSqft')).toBe(false);
  });

  it('keeps the result count on the button when a draft is re-ticked back to what is applied', async () => {
    mockedSearchListings.mockResolvedValue({ ...envelope(), total: 12 });
    renderWithClient(
      <SearchExperience initialQuery="q=Alexandria&amenities=Pool&amenities=Garage" />,
    );
    await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

    openFilters();
    expect(screen.getByRole('button', { name: 'Show 12 homes' })).toBeInTheDocument();

    // Identical request, different array order — the count must not disappear over that.
    fireEvent.click(screen.getByRole('button', { name: 'Pool' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pool' }));

    expect(screen.getByRole('button', { name: 'Show 12 homes' })).toBeInTheDocument();
  });

  describe('the Lot/Land interlock', () => {
    it('clears and disables the dwelling controls when land is the only home type', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria&beds=3&minSqft=2000" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      fireEvent.click(screen.getByRole('button', { name: /Land/ }));

      // Cleared *and* disabled, with the one visible explanation — a parcel has no bedrooms, so
      // `propertyType=Land&beds=3` is a guaranteed empty page with nothing on screen to explain it.
      expect(screen.getByLabelText('More bedrooms')).toBeDisabled();
      expect(screen.getByLabelText('Fewer bedrooms')).toBeDisabled();
      expect(screen.getByLabelText('Square Feet')).toBeDisabled();
      expect(screen.getByText(PARCEL_INTERLOCK_HINT)).toBeInTheDocument();

      showHomes();

      expect(currentParams().get('propertyType')).toBe('Land');
      expect(currentParams().has('beds')).toBe(false);
      expect(currentParams().has('minSqft')).toBe(false);
    });

    it('leaves the dwelling controls alone for a home type that has bedrooms', async () => {
      renderWithClient(<SearchExperience initialQuery="q=Alexandria&beds=3" />);
      await waitFor(() => expect(mockedSearchListings).toHaveBeenCalled());

      openFilters();
      fireEvent.click(screen.getByRole('button', { name: /Condo/ }));

      expect(screen.getByLabelText('More bedrooms')).toBeEnabled();
      expect(screen.queryByText(PARCEL_INTERLOCK_HINT)).not.toBeInTheDocument();

      showHomes();

      expect(currentParams().get('beds')).toBe('3');
    });
  });
});

/**
 * A search that matched nothing, a search still running, and a search that failed are three
 * different things, and a user who cannot tell them apart reads all three as a broken site.
 */
describe('an empty result set is not a failure and not a load', () => {
  it('says so plainly, and offers the action that widens the search', async () => {
    mockedSearchListings.mockResolvedValue({ ...envelope(), results: [], total: 0 });

    renderWithClient(<SearchExperience initialQuery="q=Alexandria&beds=5" />);

    const empty = await screen.findByTestId('search-empty-state');
    expect(empty).toHaveTextContent('No homes match your filters');
    // Distinct from the error surface, which is the only thing rendering role="alert" here.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));

    // It used to call `window.location.reload()`, which reloaded the same filtered URL and
    // therefore cleared nothing at all.
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).has('beds')).toBe(false),
    );
  });

  it('does not offer to clear filters when there are none to clear', async () => {
    mockedSearchListings.mockResolvedValue({ ...envelope(), results: [], total: 0 });

    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);

    const empty = await screen.findByTestId('search-empty-state');
    expect(empty).toHaveTextContent('No homes to show here');
    expect(screen.queryByRole('button', { name: 'Clear all filters' })).not.toBeInTheDocument();
  });
});

describe('search analytics (#826)', () => {
  beforeEach(() => mockTrackEvent.mockReset());

  const searchCalls = () => mockTrackEvent.mock.calls.filter(([name]) => name === 'search');

  it('sends one search event with the result count when results arrive', async () => {
    mockedSearchListings.mockResolvedValue({
      ...envelope(),
      results: [aListingCardRow()],
      total: 1,
    });
    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(searchCalls()).toHaveLength(1));
    expect(searchCalls()[0][1]).toEqual({
      surface: 'search',
      props: { result_count: 1, is_zero_result: false },
    });
  });

  it('flags a zero-result search and carries no query text', async () => {
    mockedSearchListings.mockResolvedValue({ ...envelope(), results: [], total: 0 });
    renderWithClient(<SearchExperience initialQuery="q=Alexandria&beds=5" />);
    await waitFor(() => expect(searchCalls()).toHaveLength(1));
    expect(searchCalls()[0][1].props).toEqual({ result_count: 0, is_zero_result: true });
    expect(JSON.stringify(mockTrackEvent.mock.calls)).not.toContain('Alexandria');
  });

  it('sends the new count after a filter change, not the old one', async () => {
    mockedSearchListings.mockResolvedValue({
      ...envelope(),
      results: [aListingCardRow(), aListingCardRow({ id: 'second' })],
      total: 2,
    });
    const { rerender } = renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    await waitFor(() => expect(searchCalls()).toHaveLength(1));
    mockedSearchListings.mockResolvedValue({ ...envelope(), results: [], total: 0 });
    rerender(<SearchExperience initialQuery="q=Alexandria&beds=5" />);
    await waitFor(() => expect(searchCalls()).toHaveLength(2));
    expect(searchCalls()[1][1].props).toEqual({ result_count: 0, is_zero_result: true });
  });

  it('sends nothing while the request is still loading', () => {
    mockedSearchListings.mockReturnValue(new Promise(() => undefined));
    renderWithClient(<SearchExperience initialQuery="q=Alexandria" />);
    expect(searchCalls()).toHaveLength(0);
  });
});
