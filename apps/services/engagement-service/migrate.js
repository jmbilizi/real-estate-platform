/**
 * Migration entry point for the `migrate` initContainer and for the `migrate` and `migrate-down`
 * Nx targets. Webpack does not bundle it. The Dockerfile copies it together with `db/`.
 *
 *   node migrate.js [up]              apply every pending migration of both lineages
 *   node migrate.js down <lineage>    revert the last migration of one lineage
 *
 * Each lineage has its own directory, schema and `pgmigrations` table.
 */

const path = require('node:path');
const { Client } = require('pg');

const LINEAGES = ['services', 'connect'];
const MIGRATIONS_TABLE = 'pgmigrations';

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
    host: required('ENGAGEMENT_DB_HOST'),
    port: Number(required('ENGAGEMENT_DB_PORT')),
    database: required('ENGAGEMENT_DB_NAME'),
    user: required('ENGAGEMENT_DB_USER'),
    password: required('MESSAGING_SERVICE_DB_USER_PASSWORD'),
  };
}

async function runLineage(connection, lineage, direction) {
  // Loaded here because node-pg-migrate is an ES module that Jest cannot require.
  const { runner } = require('node-pg-migrate');
  await runner({
    databaseUrl: connection,
    dir: path.join(__dirname, 'db', lineage, 'migrations'),
    direction,
    schema: lineage,
    createSchema: true,
    migrationsTable: MIGRATIONS_TABLE,
    // Replicas start together. The second one waits, then finds nothing to run.
    advisoryLockMode: 'wait',
  });
}

/** Removes the bookkeeping table and the schema after the last down. RESTRICT keeps any table. */
async function dropEmptyLineage(connection, lineage) {
  const client = new Client(connection);
  await client.connect();
  try {
    const table = `"${lineage}"."${MIGRATIONS_TABLE}"`;
    const { rows } = await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
    if (rows.length === 0) {
      await client.query(`BEGIN; DROP TABLE ${table}; DROP SCHEMA "${lineage}" RESTRICT; COMMIT`);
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

async function main([direction = 'up', lineage] = []) {
  const connection = connectionConfig();
  if (direction === 'up' && lineage === undefined) {
    for (const each of LINEAGES) {
      await withRetry(() => runLineage(connection, each, 'up'));
      console.info(`Lineage ${each}: migrations are applied.`);
    }
  } else if (direction === 'down' && LINEAGES.includes(lineage)) {
    await runLineage(connection, lineage, 'down');
    await dropEmptyLineage(connection, lineage);
  } else {
    throw new Error(`Usage: node migrate.js [up] | down <${LINEAGES.join('|')}>`);
  }
}

module.exports = { MAX_ATTEMPTS, connectionConfig, isTransientStartupFailure, main, withRetry };

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
