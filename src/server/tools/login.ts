// The login and logout tools. `login` asks the Source to open its own login page in a real browser
// window and save the session itself; `logout` makes the Source forget its login and delete the file
// it keeps for it. The tools only pick a Source by id; the path is fixed inside the Source, and no
// secret passes through the tool's input or output (ADR 0006).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { CallToolResult, ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RefusedError } from '../../core/errors.js';
import { sourceFor, toolError, toolResult, type ServerContext } from '../context.js';

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

const sourceId = z.string().min(1).describe('A Source id.');

/** How often `login` reports progress while the window is open, so a client with a short tool timeout keeps waiting. */
export const LOGIN_PROGRESS_MS = 10_000;

/** Runs a tool body and turns any throw into an `isError` result with the message only. */
function guard<A>(fn: (args: A, extra: Extra) => Promise<CallToolResult>): (args: A, extra: Extra) => Promise<CallToolResult> {
  return async (args, extra) => {
    try {
      return await fn(args, extra);
    } catch (err) {
      return toolError(err);
    }
  };
}

/**
 * Sends `notifications/progress` now and every LOGIN_PROGRESS_MS while `work` runs, when the
 * client asked for progress (`_meta.progressToken`); `progress` is the seconds waited. The timer
 * stops when `work` settles, whichever way. A failed send is ignored: progress is a courtesy.
 */
async function withProgress<T>(extra: Extra, message: string, work: Promise<T>): Promise<T> {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) return work;
  let progress = 0;
  const send = () => {
    extra
      .sendNotification({ method: 'notifications/progress', params: { progressToken, progress, message } })
      .catch(() => undefined);
    progress += LOGIN_PROGRESS_MS / 1000;
  };
  send();
  const timer = setInterval(send, LOGIN_PROGRESS_MS);
  try {
    return await work;
  } finally {
    clearInterval(timer);
  }
}

export function registerLoginTools(server: McpServer, ctx: ServerContext): void {
  server.registerTool(
    'login',
    {
      description:
        'Log in to a Source in a real browser window: botticelli opens the Source\'s own login page, the user logs in there, and botticelli saves the session itself (nothing secret passes through the chat). Blocks until the login is confirmed, the window is closed, or 5 minutes pass; cancelling the call closes the window and saves nothing. Sends progress notifications while it waits when the call carries a progress token. `source`: a Source id, e.g. "pinterest".',
      inputSchema: { source: sourceId },
      // It writes a login file (not read-only) but deletes nothing (not destructive); it opens the
      // Source's live site, so it reaches the open world.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guard(async ({ source }, extra) => {
      const s = sourceFor(ctx, source);
      if (!s.login) throw new RefusedError(`${s.id} has no interactive login`);
      // The call's cancel (a client's cancel or its own timeout) closes the window and saves nothing,
      // so a retry is not refused as "already open".
      const login = s.login({ signal: extra.signal });
      const message = await withProgress(extra, `${s.id}: waiting for the login in the browser window`, login);
      return toolResult({ source: s.id, message });
    })
  );

  server.registerTool(
    'logout',
    {
      description:
        'Log out of a Source: delete the login botticelli keeps for it at its default path, so the next call is anonymous, with no restart. A login set through an env var is not touched; the answer says how to remove it. `source`: a Source id, e.g. "pinterest".',
      inputSchema: { source: sourceId },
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
