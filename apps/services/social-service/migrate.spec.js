const { createHash } = require('node:crypto');
const {
  LOCK_ID,
  MAX_ATTEMPTS,
  connectionConfig,
  isTransientStartupFailure,
  main,
  withRetry,
} = require('./migrate');

const failure = (code) => Object.assign(new Error(code ?? 'no code'), { code });
const ENV = {
  SOCIAL_DB_HOST: 'h',
  SOCIAL_DB_PORT: '5432',
  SOCIAL_DB_NAME: 'messaging_db',
  SOCIAL_DB_USER: 'u',
  MESSAGING_SERVICE_DB_USER_PASSWORD: 'a/b+c@d=',
};

describe('migrate.js', () => {
  const originalEnv = process.env;
  let logged;
  beforeEach(() => {
    logged = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    logged.mockRestore();
    process.env = originalEnv;
  });

  it.each(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', '3D000', '42501', '28P01', '57P03'])(
    'treats %s as transient',
    (code) => {
      expect(isTransientStartupFailure(failure(code))).toBe(true);
    },
  );

  it.each(['42601', '42P01', '23505', undefined])('treats %s as permanent', (code) => {
    expect(isTransientStartupFailure(failure(code))).toBe(false);
  });

  it('retries a transient failure with a delay that doubles to 10 s', async () => {
    const delays = [];
    const action = jest.fn();
    for (let i = 0; i < 4; i++) action.mockRejectedValueOnce(failure('ECONNREFUSED'));
    action.mockResolvedValue('done');

    await expect(withRetry(action, async (ms) => delays.push(ms))).resolves.toBe('done');
    expect(delays).toEqual([2000, 4000, 8000, 10000]);
  });

  it('stops after the last attempt', async () => {
    const action = jest.fn().mockRejectedValue(failure('ECONNREFUSED'));
    await expect(withRetry(action, async () => {})).rejects.toThrow('ECONNREFUSED');
    expect(action).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  });

  it('does not retry a permanent failure', async () => {
    const action = jest.fn().mockRejectedValue(failure('42601'));
    await expect(withRetry(action, async () => {})).rejects.toThrow('42601');
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('names the missing variable and ignores DATABASE_URL', () => {
    expect(() => connectionConfig({ DATABASE_URL: 'postgresql://x/property_db' })).toThrow(
      'SOCIAL_DB_HOST is not set.',
    );
  });

  it('keeps a password with URL characters as it is', () => {
    expect(connectionConfig(ENV)).toMatchObject({ password: 'a/b+c@d=', port: 5432 });
  });

  it('refuses an unknown direction', async () => {
    process.env = { ...originalEnv, ...ENV };
    await expect(main(['sideways'])).rejects.toThrow('Usage');
  });

  it('locks a key that comes from the schema and the table name', () => {
    const expected = createHash('sha256').update('connect.pgmigrations').digest().readInt32BE(0);
    expect(LOCK_ID).toBe(expected);
  });
});
