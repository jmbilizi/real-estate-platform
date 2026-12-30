import { getCategory } from './categories';
import { buildBriefText, EMPTY_DRAFT, loadDraft, saveDraft } from './brief';

describe('buildBriefText', () => {
  const category = getCategory('movers')!;

  it('gives clean text and skips blank answers', () => {
    const text = buildBriefText({
      category,
      draft: {
        ...EMPTY_DRAFT,
        address: ' 5 Own Rd ',
        answers: { floors: '2', elevator: '' },
        notes: ' Narrow stairs ',
      },
    });
    expect(text).toContain('Home brief: Movers');
    expect(text).toContain('Address: 5 Own Rd');
    expect(text).toContain('- Floors to carry items up or down: 2');
    expect(text).not.toContain('elevator');
    expect(text).toContain('Notes\nNarrow stairs');
    expect(text).toContain('Real Broker, LLC');
  });

  it('gives no address line when the address is blank', () => {
    expect(buildBriefText({ category, draft: EMPTY_DRAFT })).not.toMatch(/Address:/);
  });
});

describe('draft storage', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('round-trips in session storage and uses no network', () => {
    const fetchSpy = jest.fn();
    const realFetch = global.fetch;
    global.fetch = fetchSpy;
    saveDraft('roofing', { ...EMPTY_DRAFT, notes: 'x'.repeat(5) });
    expect(loadDraft('roofing').notes).toBe('xxxxx');
    expect(loadDraft('painting')).toEqual(EMPTY_DRAFT);
    expect(fetchSpy).not.toHaveBeenCalled();
    global.fetch = realFetch;
  });

  it('cuts restored notes to the limit', () => {
    window.sessionStorage.setItem(
      'cribstop.services-brief.roofing',
      JSON.stringify({ address: '', answers: {}, notes: 'x'.repeat(1500) }),
    );
    expect(loadDraft('roofing').notes).toHaveLength(1000);
  });

  it('drops stored answers that are not text', () => {
    window.sessionStorage.setItem(
      'cribstop.services-brief.roofing',
      JSON.stringify({ address: '', answers: { a: 'ok', b: 5, c: null }, notes: '' }),
    );
    expect(loadDraft('roofing').answers).toEqual({ a: 'ok' });
  });

  it('survives broken stored data', () => {
    window.sessionStorage.setItem('cribstop.services-brief.roofing', '{not json');
    expect(loadDraft('roofing')).toEqual(EMPTY_DRAFT);
  });
});
