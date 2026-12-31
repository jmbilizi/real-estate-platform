import { Pool } from 'pg';
import { envInt } from './env';

/** The part of `pg.Pool` the routes use, so tests can pass a fake. */
export interface Queryable {
  query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

interface Connectable extends Queryable {
  connect(): Promise<Queryable & { release(): void }>;
}

/**
 * Runs `work` in a transaction that holds one lock per account. A second request of the same
 * account waits, then reads the rows that the first one wrote. Without the lock, parallel
 * requests all count the same rows and all pass a limit. A pool without `connect` (a test fake)
 * runs `work` with no transaction.
 */
export async function withAccountLock<T>(
  pool: Queryable,
  accountId: string,
  work: (db: Queryable) => Promise<T>,
): Promise<T> {
  if (!('connect' in pool)) return work(pool);
  const client = await (pool as Connectable).connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `media:${accountId}`,
    ]);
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
    host: required('MEDIA_DB_HOST'),
    port: Number(required('MEDIA_DB_PORT')),
    database: required('MEDIA_DB_NAME'),
    user: required('MEDIA_DB_USER'),
    password: required('MESSAGING_SERVICE_DB_USER_PASSWORD'),
    max: envInt('MEDIA_DB_POOL_MAX', 5),
    // Below the 5 s gateway timeout, so a stuck query frees its connection first.
    statement_timeout: envInt('MEDIA_DB_STATEMENT_TIMEOUT_MS', 4000),
    connectionTimeoutMillis: envInt('MEDIA_DB_CONNECT_TIMEOUT_MS', 3000),
  });
  // Without a listener a dropped idle connection stops the process. Log the message only: the error
  // object holds the client and its cancel key.
  pool.on('error', (error) => console.error('Idle database connection failed:', error.message));
  return pool;
}
