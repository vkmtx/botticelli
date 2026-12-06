// The logout tool: the Source forgets its login and deletes the file it keeps for it. The tool
// only picks a Source by id; the path is fixed inside the Source (ADR 0006).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RefusedError } from '../../core/errors.js';
import { sourceFor, toolError, toolResult, type ServerContext } from '../context.js';

/** Runs a tool body and turns any throw into an `isError` result with the message only. */
function guard<A>(fn: (args: A) => Promise<CallToolResult>): (args: A) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return await fn(args);
    } catch (err) {
      return toolError(err);
    }
  };
}

export function registerLoginTools(server: McpServer, ctx: ServerContext): void {
  server.registerTool(
    'logout',
    {
      description:
        'Log out of a Source: delete the login botticelli keeps for it at its default path, so the next call is anonymous, with no restart. A login set through an env var is not touched; the answer says how to remove it. `source`: a Source id, e.g. "pinterest".',
      inputSchema: { source: z.string().min(1) },
      // Deleting the login is destructive: a client that honours the hint asks before a
      // prompt-injected call can log the user out (#52).
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    guard(async ({ source }) => {
      const s = sourceFor(ctx, source);
      if (!s.logout) throw new RefusedError(`${s.id} has no login to log out of`);
      return toolResult({ source: s.id, message: await s.logout() });
    })
  );
}
