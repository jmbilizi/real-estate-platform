import { createHttpIntrospectionClient } from './account-introspection';

const ID = '0190a000-0000-7000-8000-00000000000a';

describe('introspection client', () => {
  const client = createHttpIntrospectionClient({ url: 'http://account/introspect', timeoutMs: 50 });
  const answer = (status: number, body: unknown): jest.SpyInstance =>
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: status < 400, status, json: async () => body } as Response);
  afterEach(() => jest.restoreAllMocks());

  it('answers signed-out with no credential and makes no call', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    expect(await client.introspect({})).toEqual({ kind: 'signed-out' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reads the account id and roles of a valid credential', async () => {
    answer(200, { isValid: true, accountId: ID, roles: ['User', 3] });
    expect(await client.introspect({ cookie: 'c' })).toEqual({
      kind: 'account',
      accountId: ID,
      roles: ['User'],
    });
  });

  it('answers signed-out for an invalid credential', async () => {
    answer(200, { isValid: false });
    expect(await client.introspect({ cookie: 'c' })).toEqual({ kind: 'signed-out' });
  });

  it.each([
    [500, {}],
    [200, { isValid: true, accountId: 'x' }],
  ])('answers unavailable for %s %j', async (status, body) => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    answer(status, body);
    expect(await client.introspect({ cookie: 'c' })).toEqual({ kind: 'unavailable' });
  });

  it('answers unavailable when the call fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));
    expect(await client.introspect({ cookie: 'c' })).toEqual({ kind: 'unavailable' });
  });
});
