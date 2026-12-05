module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  testTimeout: 30000,
  collectCoverageFrom: ['src/**/*.ts', '!src/main.ts', '!src/db/schema.ts'],
  coverageReporters: ['text-summary', 'text'],
  // Fails `pnpm test:cov` (and CI) if any metric drops under 85%.
  coverageThreshold: { global: { statements: 85, branches: 85, functions: 85, lines: 85 } },
};
