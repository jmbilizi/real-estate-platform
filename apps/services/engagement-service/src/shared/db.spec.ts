import { createPool } from './db';

describe('createPool', () => {
  const originalEnv = process.env;
  afterEach(() => {
    process.env = originalEnv;
  });

  it('names a missing variable and ignores DATABASE_URL', () => {
    process.env = { DATABASE_URL: 'postgresql://x@localhost/property_db' };
    expect(() => createPool()).toThrow('ENGAGEMENT_DB_HOST is not set');
  });

  it('opens no connection and survives an error on an idle connection', async () => {
    process.env = {
      ENGAGEMENT_DB_HOST: 'h',
      ENGAGEMENT_DB_PORT: '5432',
      ENGAGEMENT_DB_NAME: 'messaging_db',
      ENGAGEMENT_DB_USER: 'u',
      MESSAGING_SERVICE_DB_USER_PASSWORD: 'a/b+c@d=',
    };
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const pool = createPool();
    expect(pool.totalCount).toBe(0);
    pool.emit('error', new Error('dropped'), undefined as never);
    expect(logged).toHaveBeenCalled();
    await pool.end();
    logged.mockRestore();
  });
});
