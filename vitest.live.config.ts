import { defineConfig } from 'vitest/config';

// Live canary: hits real Pinterest / Are.na. Not run in CI by default.
export default defineConfig({
  test: {
    include: ['test/live/**/*.test.ts'],
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
