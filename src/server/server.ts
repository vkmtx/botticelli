import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerContext } from './context.js';
import { registerHealthTools } from './tools/health.js';
import { registerLibraryTools } from './tools/library.js';
import { registerReadTools } from './tools/read.js';
import { registerVideoTools } from './tools/video.js';

// src/server/ and dist/server/ are both two levels below the package root.
const { version } = createRequire(import.meta.url)('../../package.json') as { version: string };

/** The botticelli MCP server over `ctx`. Not connected: the caller picks the transport. */
export function createBotticelliServer(ctx: ServerContext): McpServer {
  // Declaring `tools` up front installs the tools/list handler even before a tool exists.
  const server = new McpServer({ name: 'botticelli', version }, { capabilities: { tools: {} } });
  registerReadTools(server, ctx);
  registerLibraryTools(server, ctx);
  registerVideoTools(server, ctx);
  registerHealthTools(server, ctx);
  return server;
}
