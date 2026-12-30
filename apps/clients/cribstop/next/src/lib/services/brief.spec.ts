import { toListingDetailView } from '@/lib/api/listings';
import { aListingDetail } from '@/test/fixtures';
import { getCategory } from './categories';
import {
  buildBriefText,
  EMPTY_DRAFT,
  loadDraft,
  mapListingToHome,
  saveDraft,
  sourceLine,
} from './brief';

const view = (listing: Record<string, unknown> = {}) =>
  toListingDetailView(aListingDetail({ listing: listing as never }));
const labels = (listing: Record<string, unknown> = {}) =>
  mapListingToHome(view(listing)).facts.map((f) => f.label);

describe('mapListingToHome', () => {
  it('fills the facts the listing has', () => {
    const home = mapListingToHome(
      view({
        facts: {
          parking: null,
          heating: ['Forced Air'],
          cooling: ['Central A/C'],
          appliances: ['Oven'],
          basement: ['Finished'],
          flooring: ['Hardwood', ' '],
          interior: null,
          exterior: null,
        },
      }),
    );
    expect(home.address).toBe('100 Test St, Bethesda, MD 20814');
    expect(Object.fromEntries(home.facts.map((f) => [f.key, f.value]))).toEqual({
      homeType: 'Single Family',
      yearBuilt: '1994',
      floorArea: '1,800 sqft',
      beds: '3',
      baths: '2',
      lotSize: '6,000 sqft',
      heating: 'Forced Air',
      cooling: 'Central A/C',
      basement: 'Finished',
      flooring: 'Hardwood',
    });
    expect(home.facts.every((f) => f.fromListing)).toBe(true);
  });

  it('shows no row for a missing fact', () => {
    const names = labels({ yearBuilt: null, sqft: null, beds: null, baths: null, lotSqft: null });
    expect(names).toEqual(['Home type']);
  });

  it('keeps a withheld address empty and reveals it nowhere else', () => {
    const home = mapListingToHome(view({ address: null, latitude: null, longitude: null }));
    expect(home.addressWithheld).toBe(true);
    expect(home.address).toBe('');
    const text = buildBriefText({
      category: getCategory('plumbing')!,
      draft: { ...EMPTY_DRAFT, address: home.address, facts: home.facts },
      source: home,
    });
    expect(text).not.toMatch(/Test St|20814/);
    expect(text).not.toMatch(/Address:/);
  });

  it('never carries price, agent, remarks, photos, seller data or an MLS number', () => {
    const home = mapListingToHome(
      view({
        description: 'SECRET REMARKS',
        price: 750000,
        listAgentPhone: '555-0100',
        listingAgentName: 'Agent Smith',
        alsoListedAs: [{ id: '1', mlsNumber: 'MLS-999' }],
      }),
    );
    const json = JSON.stringify(home);
    expect(json).not.toMatch(/SECRET|750000|555-0100|Agent|MLS-999|example\.com/);
  });

  it('drops dwelling stats for a parcel', () => {
    const names = labels({ propertyType: 'Land', beds: null, baths: null, sqft: null });
    expect(names).toEqual(['Home type', 'Year built', 'Lot size']);
  });
});

describe('buildBriefText', () => {
  const category = getCategory('movers')!;
  const home = mapListingToHome(view());

  it('gives clean text with the source line when a fact came from a listing', () => {
    const text = buildBriefText({
      category,
      draft: {
        ...EMPTY_DRAFT,
        address: home.address,
        facts: home.facts,
        answers: { floors: '2', elevator: '' },
        notes: ' Narrow stairs ',
      },
      source: home,
    });
    expect(text).toContain('Home brief: Movers');
    expect(text).toContain('Address: 100 Test St, Bethesda, MD 20814');
    expect(text).toContain('- Floors to carry items up or down: 2');
    expect(text).not.toContain('elevator');
    expect(text).toContain('Notes\nNarrow stairs');
    expect(text).toContain('Cribstop.com listing data');
    expect(text).toContain('sample data');
    expect(text).toContain('Real Broker, LLC');
  });

  it('omits the source line when the visitor typed every fact', () => {
    const text = buildBriefText({
      category,
      draft: {
        ...EMPTY_DRAFT,
        facts: [{ key: 'beds', label: 'Bedrooms', value: '4', fromListing: false }],
      },
      source: home,
    });
    expect(text).not.toMatch(/listing data/);
  });
});

describe('sourceLine', () => {
  it('names Bright MLS', () => {
    expect(sourceLine({ source: 'brightMLS', isSample: false })).toContain('Bright MLS');
  });
});

describe('draft storage', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('round-trips in session storage and uses no network', () => {
    const fetchSpy = jest.fn();
    const realFetch = global.fetch;
    global.fetch = fetchSpy;
    saveDraft('roofing', { ...EMPTY_DRAFT, notes: 'x'.repeat(5), homeId: 'none' });
    expect(loadDraft('roofing').notes).toBe('xxxxx');
    expect(loadDraft('painting')).toEqual(EMPTY_DRAFT);
    expect(fetchSpy).not.toHaveBeenCalled();
    global.fetch = realFetch;
  });

  it('cuts restored notes to the limit', () => {
    window.sessionStorage.setItem(
      'cribstop.services-brief.roofing',
      JSON.stringify({
        homeId: null,
        address: '',
        facts: null,
        answers: {},
        notes: 'x'.repeat(1500),
      }),
    );
    expect(loadDraft('roofing').notes).toHaveLength(1000);
  });

  it('drops stored answers that are not text', () => {
    window.sessionStorage.setItem(
      'cribstop.services-brief.roofing',
      JSON.stringify({ answers: { a: 'ok', b: 5, c: null } }),
    );
    expect(loadDraft('roofing').answers).toEqual({ a: 'ok' });
  });

  it('drops stored facts that are malformed', () => {
    window.sessionStorage.setItem(
      'cribstop.services-brief.roofing',
      JSON.stringify({
        facts: [null, { key: 'beds', label: 'Bedrooms', value: 4, fromListing: true }],
      }),
    );
    expect(loadDraft('roofing').facts).toEqual([]);
  });

  it('survives broken stored data', () => {
    window.sessionStorage.setItem('cribstop.services-brief.roofing', '{not json');
    expect(loadDraft('roofing')).toEqual(EMPTY_DRAFT);
  });
});
