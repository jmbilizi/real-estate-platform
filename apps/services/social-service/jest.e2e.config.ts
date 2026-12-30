/** Needs a running service and Postgres. Driven by the `e2e` target, never by `nx test`. */
export default {
  displayName: 'social-service-e2e',
  preset: '../../../jest.preset.js',
  rootDir: '.',
  testMatch: ['**/tests/**/*.e2e.spec.ts'],
  globalSetup: '<rootDir>/tests/support/global-setup.ts',
  globalTeardown: '<rootDir>/tests/support/global-teardown.ts',
  maxWorkers: 1,
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  setupFilesAfterEnv: ['<rootDir>/tests/support/loopback-supertest.ts'],
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../../coverage/apps/services/social-service-e2e',
};
