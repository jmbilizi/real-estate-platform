/**
 * Migration entry point for the `migrate` initContainer and for the `migrate` and `migrate-down`
 * Nx targets. Webpack does not bundle it. The Dockerfile copies it together with `db/`.
 *
 *   node migrate.js [up]    apply every pending migration
 *   node migrate.js down    revert the last migration
 *
 * The `pgmigrations` table is in the `services` schema. The database can hold the migration table
 * of another service in its own schema. Each service uses its own advisory lock key.
 */

const { createHash } = require('node:crypto');
const path = require('node:path');
const { Client } = require('pg');

const SCHEMA = 'services';
const MIGRATIONS_TABLE = 'pgmigrations';

// node-pg-migrate locks one fixed key by default, so two services that migrate one database would
// wait on each other, or one would skip. This key comes from the schema and the table name.
const LOCK_ID = createHash('sha256')
  .update(`${SCHEMA}.${MIGRATIONS_TABLE}`)
  .digest()
  .readInt32BE(0);

// Same policy as account-service MigrateWithRetryAsync and property-service migrate.js.
const MAX_ATTEMPTS = 12;
const INITIAL_DELAY_MS = 2000;
const MAX_DELAY_MS = 10000;

const TRANSIENT_CODES = new Set([
  // Postgres is not scheduled yet or does not accept connections.
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ECONNRESET',
  '3D000', // database not created yet
  '42501', // ownership or grants not applied yet
  '28P01', // password not synced yet
  '57P03', // server is starting
]);

/** Only a start failure is retried. Bad SQL must fail at once. */
function isTransientStartupFailure(error) {
  return TRANSIENT_CODES.has(error?.code);
}

function connectionConfig(env = process.env) {
  const required = (name) => {
    if (!env[name]) throw new Error(`${name} is not set.`);
    return env[name];
  };
  return {
    host: required('SERVICES_DB_HOST'),
    port: Number(required('SERVICES_DB_PORT')),
    database: required('SERVICES_DB_NAME'),
    user: required('SERVICES_DB_USER'),
    password: required('MESSAGING_SERVICE_DB_USER_PASSWORD'),
  };
}

async function runMigrations(connection, direction) {
  // Loaded here because node-pg-migrate is an ES module that Jest cannot require.
  const { runner } = require('node-pg-migrate');
  await runner({
    databaseUrl: connection,
    dir: path.join(__dirname, 'db', 'migrations'),
    direction,
    schema: SCHEMA,
    createSchema: true,
    migrationsTable: MIGRATIONS_TABLE,
    // Replicas start together. The second one waits, then finds nothing to run.
    lockValue: LOCK_ID,
    advisoryLockMode: 'wait',
  });
}

/** Removes the bookkeeping table and the schema after the last down. RESTRICT keeps any table. */
async function dropEmptySchema(connection) {
  const client = new Client(connection);
  await client.connect();
  try {
    const table = `"${SCHEMA}"."${MIGRATIONS_TABLE}"`;
    const { rows } = await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
    if (rows.length === 0) {
      await client.query(`BEGIN; DROP TABLE ${table}; DROP SCHEMA "${SCHEMA}" RESTRICT; COMMIT`);
    }
  } finally {
    await client.end();
  }
}

async function withRetry(
  action,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
) {
  let delay = INITIAL_DELAY_MS;
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (!isTransientStartupFailure(error) || attempt === MAX_ATTEMPTS) throw error;
      console.error(
        `Database not ready. Retry ${attempt}/${MAX_ATTEMPTS} in ${delay / 1000}s. ${error.message}`,
      );
      await sleep(delay);
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    }
  }
}

async function main([direction = 'up'] = []) {
  const connection = connectionConfig();
  if (direction === 'up') {
    await withRetry(() => runMigrations(connection, 'up'));
    console.info('Migrations are applied.');
  } else if (direction === 'down') {
    await runMigrations(connection, 'down');
    await dropEmptySchema(connection);
  } else {
    throw new Error('Usage: node migrate.js [up | down]');
  }
}

module.exports = {
  LOCK_ID,
  MAX_ATTEMPTS,
  SCHEMA,
  connectionConfig,
  isTransientStartupFailure,
  main,
  withRetry,
};

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
