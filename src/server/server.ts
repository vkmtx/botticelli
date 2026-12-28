import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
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
  wrapRegisterTool(server, ctx);
  registerReadTools(server, ctx);
  registerLibraryTools(server, ctx);
  registerVideoTools(server, ctx);
  registerHealthTools(server, ctx);
  registerLoginTools(server, ctx);
  return server;
}

type AnyCallback = (...args: unknown[]) => Promise<CallToolResult>;
/** Every tool declares its params as a raw shape, `{}` when it has none. */
type ToolConfig = { inputSchema: z.ZodRawShape };
type Register = (name: string, config: ToolConfig, cb: AnyCallback) => unknown;

/**
 * What holds for every tool, set where it is registered so that none can miss it:
 * - a param the tool does not have is refused by name, not dropped (an ignored filter would look applied);
 * - every result, success or `isError`, ends with one `Notice: …` text per Source that has one now
 *   (an expired login). The Source words it and never puts a secret in it.
 */
function wrapRegisterTool(server: McpServer, ctx: ServerContext): void {
  const register = server.registerTool.bind(server) as unknown as (name: string, config: unknown, cb: AnyCallback) => unknown;
  const wrapped: Register = (name, config, cb) =>
    register(name, { ...config, inputSchema: z.strictObject(config.inputSchema) }, async (...args) => {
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
