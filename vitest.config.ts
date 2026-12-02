import { defineConfig } from 'vitest/config';

// Offline suite: never touches the network. Live checks against real sources live in
// test/live and run with `npm run test:live`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/live/**', 'node_modules/**'],
    // Report only, no threshold yet. Used by `npm run test:coverage` (CI, Node 24).
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text-summary', 'json-summary', 'html'],
    },
  },
});
