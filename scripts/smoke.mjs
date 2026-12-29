#!/usr/bin/env node
// Install smoke test: start an installed `botticelli` bin over stdio from an empty folder and
// check that it lists the expected tools. No network.
//   node scripts/smoke.mjs <path to the installed botticelli bin>
// The cache goes to BOTTICELLI_CACHE_DIR when set, otherwise to a fresh temp dir.
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const EXPECTED = ['collection', 'frames', 'get', 'health', 'library', 'login', 'logout', 'look', 'moodboard', 'palette', 'related', 'remove', 'save', 'search', 'visual_search'];

async function main() {
  const bin = process.argv[2];
  if (!bin) throw new Error('usage: node scripts/smoke.mjs <path to the installed botticelli bin>');

  const cwd = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-smoke-')));
  const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === 'string'));
  env.BOTTICELLI_CACHE_DIR ??= path.join(cwd, 'cache');

  const transport = new StdioClientTransport({ command: bin, args: [], cwd, env });
  const client = new Client({ name: 'botticelli-smoke', version: '0.0.0' });
  await client.connect(transport);
  try {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    console.log(`tools: ${names.join(',')}`);
    if (names.join(',') !== EXPECTED.join(',')) {
      throw new Error(`expected tools ${EXPECTED.join(',')}`);
    }
    console.log('SMOKE OK');
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(`smoke failed: ${err?.message ?? err}`);
  process.exit(1);
});
