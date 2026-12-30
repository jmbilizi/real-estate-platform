import { loadProfessional, loadProfessionals } from './services-server';

const mockFetch = jest.fn();
jest.mock('@/app/api/_lib/gateway', () => ({ fetchGateway: (...a: unknown[]) => mockFetch(...a) }));

const ID = '3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5b';
const profile = {
  id: ID,
  businessName: 'Sample Movers',
  about: 'Sample text.',
  categories: ['movers'],
  servicePlaces: ['md/rockville'],
  licenseChecked: null,
};

describe('loadProfessional', () => {
  beforeEach(() => mockFetch.mockReset());

  it('returns the profile', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => profile });
    const state = await loadProfessional(ID);
    expect(state.status).toBe('ready');
    expect(mockFetch.mock.calls[0][0]).toBe(`/services/public/professionals/${ID}`);
  });

  it('gives not-found for 404 and does not call the gateway for a bad id', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    expect((await loadProfessional('11111111-5a4d-4e6f-8a9b-0c1d2e3f4a5b')).status).toBe(
      'not-found',
    );
    mockFetch.mockClear();
    expect((await loadProfessional('x/../y')).status).toBe('not-found');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('gives error for a failed call, a 500 and a body of the wrong shape', async () => {
    mockFetch.mockRejectedValueOnce(new Error('down'));
    expect((await loadProfessional('22222222-5a4d-4e6f-8a9b-0c1d2e3f4a5b')).status).toBe('error');
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    expect((await loadProfessional('33333333-5a4d-4e6f-8a9b-0c1d2e3f4a5b')).status).toBe('error');
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 1 }) });
    expect((await loadProfessional('44444444-5a4d-4e6f-8a9b-0c1d2e3f4a5b')).status).toBe('error');
  });
});

describe('loadProfessionals', () => {
  beforeEach(() => mockFetch.mockReset());

  it('calls the list with an encoded place and parses the page', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ date: '2026-12-30', items: [], nextCursor: null }),
    });
    const state = await loadProfessionals({ category: 'movers', place: 'md|silver spring' });
    expect(state.status).toBe('ready');
    expect(mockFetch.mock.calls[0][0]).toBe(
      '/services/public/professionals?category=movers&place=md%7Csilver+spring',
    );
  });

  it('refuses a bad place without a call, and maps a failure to error', async () => {
    expect((await loadProfessionals({ category: 'movers', place: 'Nowhere' })).status).toBe(
      'bad-place',
    );
    expect(mockFetch).not.toHaveBeenCalled();
    mockFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    expect((await loadProfessionals({ category: 'movers', place: 'md|x' })).status).toBe('error');
  });
});
