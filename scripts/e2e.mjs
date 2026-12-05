#!/usr/bin/env node
// Live end-to-end check of the built server over stdio: search → look → save → moodboard against
// the real Source. Run `npm run build` first.
//   node scripts/e2e.mjs          full run, prints the Sheet and Moodboard paths, then `E2E OK`
//   node scripts/e2e.mjs --list   prints `tools: <sorted names>` (no network)
// Everything it writes (Library, cache, Sheet) lands in a fresh temp dir.
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const server = fileURLToPath(new URL('../dist/server/index.js', import.meta.url));
const listOnly = process.argv.includes('--list');

class StepError extends Error {}

function textOf(result) {
  return (result.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
}

async function main() {
  if (!existsSync(server)) throw new StepError(`${server} is missing: run \`npm run build\` first`);
  const tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-e2e-')));
  const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === 'string'));
  env.BOTTICELLI_CACHE_DIR = path.join(tmp, 'cache');

  const transport = new StdioClientTransport({ command: process.execPath, args: [server], cwd: tmp, env });
  const client = new Client({ name: 'botticelli-e2e', version: '0.0.0' });
  await client.connect(transport);
  try {
    if (listOnly) {
      const names = (await client.listTools()).tools.map((t) => t.name).sort();
      console.log(`tools: ${names.join(',')}`);
      return;
    }

    const call = async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      if (result.isError) throw new StepError(`${name} failed:\n${textOf(result)}`);
      return result;
    };

    const search = await call('search', { query: 'brutalist poster typography', limit: 12, sheet: true });
    const sheet = (search.content ?? []).find((c) => c.type === 'image');
    if (!sheet) throw new StepError(`search returned no Sheet:\n${textOf(search)}`);
    const sheetPath = path.join(tmp, 'sheet.jpg');
    await writeFile(sheetPath, Buffer.from(sheet.data, 'base64'));

    await call('look', { refs: ['#1', '#2', '#3'] });
    await call('save', { refs: ['#1', '#2'], board: 'e2e' });
    const mood = JSON.parse(textOf(await call('moodboard', { board: 'e2e' })));

    const health = JSON.parse(textOf(await call('health', {})));
    const report = (health.sources ?? []).find((s) => s.source === 'pinterest');
    if (!report?.checks) throw new StepError(`health has no report for pinterest:\n${JSON.stringify(health)}`);
    for (const c of report.checks) {
      console.log(`health: ${c.capability}=${c.ok ? 'ok' : c.skipped ? 'skipped' : 'fail'}`);
    }
    const searchCheck = report.checks.find((c) => c.capability === 'search');
    if (!searchCheck?.ok) throw new StepError(`health: search check failed: ${searchCheck?.error ?? 'missing'}`);

    for (const file of [sheetPath, mood.path]) {
      if (!existsSync(file)) throw new StepError(`expected file is missing: ${file}`);
    }
    console.log(`sheet: ${sheetPath}`);
    console.log(`moodboard: ${mood.path}`);
    console.log('E2E OK');
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(err instanceof StepError ? err.message : `e2e failed: ${err?.message ?? err}`);
  process.exit(1);
});
