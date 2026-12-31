import { Pool } from 'pg';
import { envInt } from './env';

/** The part of `pg.Pool` the routes use, so tests can pass a fake. */
export interface Queryable {
  query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. See .env.example.`);
  return value;
}

/**
 * Discrete values, not `DATABASE_URL`: the root `.env` sets that variable to property_db, and a
 * password with `/` breaks a URL that Kubernetes composes without encoding.
 *
 * Creating the pool opens no connection. Name the schema in every query: the search path holds
 * neither schema.
 */
export function createPool(): Pool {
  const pool = new Pool({
    host: required('SOCIAL_DB_HOST'),
    port: Number(required('SOCIAL_DB_PORT')),
    database: required('SOCIAL_DB_NAME'),
    user: required('SOCIAL_DB_USER'),
    password: required('MESSAGING_SERVICE_DB_USER_PASSWORD'),
    max: envInt('SOCIAL_DB_POOL_MAX', 5),
    // Below the 5 s gateway timeout, so a stuck query frees its connection first.
    statement_timeout: envInt('SOCIAL_DB_STATEMENT_TIMEOUT_MS', 4000),
    connectionTimeoutMillis: envInt('SOCIAL_DB_CONNECT_TIMEOUT_MS', 3000),
  });
  // Without a listener a dropped idle connection stops the process. Log the message only: the error
  // object holds the client and its cancel key.
  pool.on('error', (error) => console.error('Idle database connection failed:', error.message));
  return pool;
}

/** Runs `work` in one transaction on one connection. `pool` must be a `pg.Pool`. */
export async function transaction<T>(
  pool: Queryable,
  work: (client: Queryable) => Promise<T>,
): Promise<T> {
  const connect = (pool as Partial<Pool>).connect?.bind(pool);
  if (connect === undefined) throw new Error('This pool cannot start a transaction.');
  const client = await connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
