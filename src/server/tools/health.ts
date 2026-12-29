// The health tool: ask every Source to check its Capabilities. ADR 0001: nothing Source-specific here.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ReadOptions } from '../../core/types.js';
import { toolError, toolResult, type ServerContext } from '../context.js';

/** Runs a tool body, with the call's cancel, and turns any throw into an `isError` result with the message only. */
function guard(fn: (read: ReadOptions) => Promise<CallToolResult>): (args: unknown, extra: ReadOptions) => Promise<CallToolResult> {
  return async (_args, { signal }) => {
    try {
      return await fn({ signal });
    } catch (err) {
      return toolError(err);
    }
  };
}

export function registerHealthTools(server: McpServer, ctx: ServerContext): void {
  server.registerTool(
    'health',
    {
      description:
        'Check every Capability of every Source with one small real request each; a Source may repair a broken endpoint meanwhile. No params.',
      inputSchema: {},
      // Not read-only: the Hunter may save a repaired Candidate. It deletes nothing of the user's.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    guard(async ({ signal }) => {
      const sources: unknown[] = [];
      for (const s of ctx.sources) {
        signal?.throwIfAborted();
        if (!s.health) {
          sources.push({ source: s.id, status: 'no health check' });
          continue;
        }
        try {
          sources.push(await s.health({ signal }));
        } catch (err) {
          sources.push({ source: s.id, error: err instanceof Error && err.message ? err.message : 'Unexpected error' });
        }
      }
      return toolResult({ sources });
    })
  );
}
