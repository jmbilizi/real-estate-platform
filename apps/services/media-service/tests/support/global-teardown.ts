import { killPort } from '@nx/node/utils';

module.exports = async function () {
  await killPort(Number(process.env.PORT ?? 3005));
};
