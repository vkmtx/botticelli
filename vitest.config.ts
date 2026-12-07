import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

/** A config dir that never exists: no test reads the developer's real default cookie file. */
const NO_CONFIG = path.join(os.tmpdir(), 'botticelli-test-no-config');

// Offline suite: never touches the network. Live checks against real sources live in
// test/live and run with `npm run test:live`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/live/**', 'node_modules/**'],
    env: { XDG_CONFIG_HOME: NO_CONFIG, APPDATA: NO_CONFIG },
    // Report only, no threshold yet. Used by `npm run test:coverage` (CI, Node 24).
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text-summary', 'json-summary', 'html'],
    },
  },
});
