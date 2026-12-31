export default {
  displayName: 'social-service',
  preset: '../../../jest.preset.js',
  testEnvironment: 'node',
  setupFiles: ['../../../tools/node/configs/jest-clock-offset.js'],
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  setupFilesAfterEnv: ['<rootDir>/tests/support/loopback-supertest.ts'],
  moduleFileExtensions: ['ts', 'js', 'html'],
  // `tests/` holds the e2e suite, which needs a running service (jest.e2e.config.ts).
  // No `<rootDir>` in these patterns: it matches nothing on Windows (root AGENTS.md).
  testPathIgnorePatterns: ['/node_modules/', '/tests/'],
  // Plain CommonJS files that run as they are.
  transformIgnorePatterns: ['/node_modules/', '/migrations/', 'social-service.migrate'],
  coverageDirectory: '../../../coverage/apps/services/social-service',
};
