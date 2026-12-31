import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { waitForPortOpen } from '@nx/node/utils';

module.exports = async function () {
  execFileSync(process.execPath, ['migrate.js'], {
    cwd: join(__dirname, '../..'),
    stdio: 'inherit',
  });
  await waitForPortOpen(Number(process.env.PORT ?? 3005), { host: 'localhost' });
};
