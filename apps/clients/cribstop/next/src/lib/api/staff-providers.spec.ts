import { fetchProviderProfile, fetchSubmittedProfiles } from './staff-providers';

const reply = (status: number, body: unknown = null): void => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status < 400,
    status,
    json: async () => body,
  }) as unknown as typeof fetch;
};

describe('staff provider client', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('uses its own texts when the service sends no message', async () => {
    reply(404);
    await expect(fetchProviderProfile('x')).rejects.toThrow(/This profile does not exist/);
    reply(503);
    await expect(fetchSubmittedProfiles()).rejects.toThrow(/profile service could not be reached/);
    global.fetch = jest.fn().mockRejectedValue(new Error('down')) as unknown as typeof fetch;
    await expect(fetchSubmittedProfiles()).rejects.toThrow(/profile service/);
  });

  it('never says lead or request', async () => {
    reply(409);
    await expect(fetchProviderProfile('x')).rejects.not.toThrow(/lead|request no longer/i);
  });

  it('keeps the message of the service', async () => {
    reply(409, { error: { code: 'conflict', message: 'Own message.' } });
    await expect(fetchProviderProfile('x')).rejects.toThrow('Own message.');
  });
});
