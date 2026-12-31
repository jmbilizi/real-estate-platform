import { createHttpIntrospectionClient } from './account-introspection';

const ACCOUNT = '0190a000-0000-7000-8000-00000000000a';
const client = createHttpIntrospectionClient({ url: 'http://account/introspect', timeoutMs: 1000 });
const cookie = 'session=abc';

describe('createHttpIntrospectionClient', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const answer = (body: unknown, status = 200): jest.SpyInstance =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

  it('makes no call without a credential', async () => {
    await expect(client.introspect({})).resolves.toEqual({ kind: 'signed-out' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards every credential header as it is', async () => {
    answer({ isValid: false });
    await client.introspect({ cookie, authorization: 'Bearer t', apiKey: 'k' });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { Cookie: cookie, Authorization: 'Bearer t', 'X-Api-Key': 'k' },
    });
  });

  it('returns the account with its role list', async () => {
    answer({
      isValid: true,
      accountId: ACCOUNT,
      roles: ['User', 'Agent', 7],
      emailConfirmed: true,
    });
    await expect(client.introspect({ cookie })).resolves.toEqual({
      kind: 'account',
      accountId: ACCOUNT,
      roles: ['User', 'Agent'],
      emailConfirmed: true,
    });
  });

  it('reads an invalid credential as signed out', async () => {
    answer({ isValid: false, accountId: null });
    await expect(client.introspect({ cookie })).resolves.toEqual({ kind: 'signed-out' });
  });

  it.each([{}, { isValid: true }, { isValid: true, accountId: 'not-a-uuid' }])(
    'reads the unknown answer %j as unavailable',
    async (body) => {
      answer(body);
      await expect(client.introspect({ cookie })).resolves.toEqual({ kind: 'unavailable' });
    },
  );

  it('reads a 500 as unavailable, never as signed out', async () => {
    answer({}, 500);
    await expect(client.introspect({ cookie })).resolves.toEqual({ kind: 'unavailable' });
  });

  it('reads a network error as unavailable, never as signed out', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(client.introspect({ cookie })).resolves.toEqual({ kind: 'unavailable' });
  });
});
