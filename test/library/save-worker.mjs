// A second botticelli process, for the tests: says "ready", waits for a line on stdin, then saves refs one after another.
// node save-worker.mjs <root> <board> <key prefix> <count>
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite'; // ships with vitest; loads the TypeScript sources as they are

const [root, board, prefix, count] = process.argv.slice(2);
const store = fileURLToPath(new URL('../../src/library/store.ts', import.meta.url));
const { module } = await runnerImport(store, { configFile: false, logLevel: 'error' });
process.stdout.write('ready\n');
await once(process.stdin, 'data');
for (let n = 0; n < Number(count); n++) {
  await module.saveRef({
    root,
    board,
    ref: { source: 'pinterest', key: `${prefix}${n}`, imageUrl: 'https://i.example/x.jpg' },
    image: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg', url: 'https://i.example/x.jpg' },
  });
}
process.exit(0);
