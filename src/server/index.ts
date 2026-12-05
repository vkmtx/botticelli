#!/usr/bin/env node
// stdio entry. stdout carries the MCP protocol only: diagnostics go to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDiskCache } from '../cache/disk.js';
import { createPinterestSource } from '../sources/pinterest/index.js';
import { createFfmpegFrames } from '../video/ffmpeg.js';
import { loadConfig } from './config.js';
import { createHandleSession } from './handles.js';
import { createBotticelliServer } from './server.js';

function fail(err: unknown): never {
  process.stderr.write(`[botticelli] ${err instanceof Error ? err.message : 'startup failed'}\n`);
  process.exit(1);
}

let loaded: Awaited<ReturnType<typeof loadConfig>>;
try {
  loaded = await loadConfig(process.cwd());
} catch (err) {
  fail(err);
}

try {
  const server = createBotticelliServer({
    sources: [createPinterestSource()],
    config: loaded.config,
    root: loaded.root,
    cache: createDiskCache(),
    handles: createHandleSession(),
    frames: createFfmpegFrames(),
  });
  await server.connect(new StdioServerTransport());
} catch (err) {
  fail(err);
}
