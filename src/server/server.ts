import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ServerContext } from './context.js';
import { registerHealthTools } from './tools/health.js';
import { registerLibraryTools } from './tools/library.js';
import { registerLoginTools } from './tools/login.js';
import { registerReadTools } from './tools/read.js';
import { registerVideoTools } from './tools/video.js';

// src/server/ and dist/server/ are both two levels below the package root.
const { version } = createRequire(import.meta.url)('../../package.json') as { version: string };

/** The botticelli MCP server over `ctx`. Not connected: the caller picks the transport. */
export function createBotticelliServer(ctx: ServerContext): McpServer {
  // Declaring `tools` up front installs the tools/list handler even before a tool exists.
  const server = new McpServer({ name: 'botticelli', version }, { capabilities: { tools: {} } });
  withNotices(server, ctx);
  registerReadTools(server, ctx);
  registerLibraryTools(server, ctx);
  registerVideoTools(server, ctx);
  registerHealthTools(server, ctx);
  registerLoginTools(server, ctx);
  return server;
}

type AnyCallback = (...args: unknown[]) => Promise<CallToolResult>;
type Register = (name: string, config: unknown, cb: AnyCallback) => unknown;

/**
 * Every tool result, success or `isError`, ends with one `Notice: …` text per Source that has one
 * now (an expired login). The Source words it and never puts a secret in it.
 */
function withNotices(server: McpServer, ctx: ServerContext): void {
  const register = server.registerTool.bind(server) as unknown as Register;
  const wrapped: Register = (name, config, cb) =>
    register(name, config, async (...args) => {
      const result = await cb(...args);
      const notices = ctx.sources.map((s) => s.notice?.()).filter((n): n is string => Boolean(n));
      if (notices.length === 0) return result;
      return {
        ...result,
        content: [...(result.content ?? []), ...notices.map((n) => ({ type: 'text' as const, text: `Notice: ${n}` }))],
      };
    });
  server.registerTool = wrapped as unknown as McpServer['registerTool'];
}
