import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/authz/**/*.test.js'],
    setupFiles: ['./test/authz/setup.js'],
    testTimeout: 15_000,
    hookTimeout: 30_000,
    sequence: { concurrent: false },
  },
});
