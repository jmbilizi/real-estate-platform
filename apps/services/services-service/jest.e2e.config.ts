/** Needs a running service and Postgres. Driven by the `e2e` target, never by `nx test`. */
export default {
  displayName: 'services-service-e2e',
  preset: '../../../jest.preset.js',
  rootDir: '.',
  testMatch: ['**/tests/**/*.e2e.spec.ts'],
  globalSetup: '<rootDir>/tests/support/global-setup.ts',
  globalTeardown: '<rootDir>/tests/support/global-teardown.ts',
  setupFilesAfterEnv: ['../../../tools/node/configs/jest-loopback-supertest.js'],
  maxWorkers: 1,
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../../coverage/apps/services/services-service-e2e',
};
