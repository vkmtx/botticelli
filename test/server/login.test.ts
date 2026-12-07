import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { CallToolResultSchema, type Progress } from '@modelcontextprotocol/sdk/types.js';
import type { LoginOptions } from '../../src/sources/types.js';
import { cleanup, connect, fakeSource, makeCtx, makeRef } from './helpers.js';

afterEach(cleanup);

type Result = Awaited<ReturnType<Client['callTool']>>;
type Content = Array<{ type: string; text?: string }>;
const content = (r: Result) => r.content as Content;

function withLogout(message = 'Logged out of Pinterest: deleted /x/pinterest.cookie. The next call is anonymous.') {
  const calls = { logout: 0 };
  const source = fakeSource([makeRef('a')], {
    logout: async () => {
      calls.logout++;
      return message;
    },
  });
  return { calls, source };
}

function withLogin(login: () => Promise<string> = async () => 'Logged in to Pinterest. The session is saved at /x/pinterest.cookie (readable only by you) and expires on 2027-06-01.') {
  const calls = { login: 0 };
  const source = fakeSource([makeRef('a')], {
    login: async () => {
      calls.login++;
      return login();
    },
  });
  return { calls, source };
}

describe('login tool', () => {
  it('returns the Source id and its message', async () => {
    const { calls, source } = withLogin();
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'login', arguments: { source: 'pinterest' } });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(content(res)[0]!.text!)).toEqual({
      source: 'pinterest',
      message: 'Logged in to Pinterest. The session is saved at /x/pinterest.cookie (readable only by you) and expires on 2027-06-01.',
    });
    expect(calls.login).toBe(1);
    await client.close();
  });

  it('a path-like source is refused and login never runs', async () => {
    const { calls, source } = withLogin();
    const client = await connect(await makeCtx({ sources: [source] }));
    for (const bad of ['../pinterest', '/tmp/x']) {
      const res = await client.callTool({ name: 'login', arguments: { source: bad } });
      expect(res.isError).toBe(true);
      expect(content(res)[0]!.text).toContain('Unknown source');
    }
    expect(calls.login).toBe(0);
    await client.close();
  });

  it('a throwing login → isError with the message only', async () => {
    const { source } = withLogin(async () => {
      const e = new Error('The Pinterest login was cancelled: the window was closed before logging in. Nothing was saved.');
      e.stack = 'STACK-SECRET';
      (e as Error & { cause?: unknown }).cause = 'SECRET-CAUSE';
      throw e;
    });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'login', arguments: { source: 'pinterest' } });
    expect(res.isError).toBe(true);
    const text = content(res).map((c) => c.text ?? '').join('\n');
    expect(content(res)[0]!.text).toBe('The Pinterest login was cancelled: the window was closed before logging in. Nothing was saved.');
    expect(text).not.toContain('SECRET');
    await client.close();
  });

  it('a Source without login is refused', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a')])] }));
    const res = await client.callTool({ name: 'login', arguments: { source: 'pinterest' } });
    expect(res.isError).toBe(true);
    expect(content(res)[0]!.text).toBe('pinterest has no interactive login');
    await client.close();
  });

  it('is neither read-only nor destructive, and reaches the open world (it opens the Source site)', async () => {
    const { source } = withLogin();
    const client = await connect(await makeCtx({ sources: [source] }));
    const tool = (await client.listTools()).tools.find((t) => t.name === 'login');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: true });
    await client.close();
  });
});

/** A login that blocks until `finish()` and records the options it got. */
function blockingLogin() {
  const seen: (LoginOptions | undefined)[] = [];
  let finish: (message: string) => void = () => {};
  const source = fakeSource([makeRef('a')]);
  source.login = (o?: LoginOptions) => {
    seen.push(o);
    return new Promise<string>((resolve, reject) => {
      finish = resolve;
      o?.signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    });
  };
  return { source, seen, finish: (m: string) => finish(m) };
}

describe('login tool: cancel', () => {
  it("passes the call's abort signal to the Source; a client cancel aborts it", async () => {
    const b = blockingLogin();
    const client = await connect(await makeCtx({ sources: [b.source] }));
    const ac = new AbortController();
    const call = client.callTool({ name: 'login', arguments: { source: 'pinterest' } }, undefined, { signal: ac.signal }).catch((e: unknown) => e);
    await vi.waitFor(() => expect(b.seen).toHaveLength(1));
    const signal = b.seen[0]?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal!.aborted).toBe(false);
    ac.abort();
    await call;
    await vi.waitFor(() => expect(signal!.aborted).toBe(true));
    await client.close();
  });
});

describe('login tool: progress', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('with a progress token, sends progress while the window is open and stops when the call ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const b = blockingLogin();
    const client = await connect(await makeCtx({ sources: [b.source] }));
    const progress: Progress[] = [];
    const call = client.callTool({ name: 'login', arguments: { source: 'pinterest' } }, CallToolResultSchema, {
      onprogress: (p) => progress.push(p),
    });
    await vi.waitFor(() => expect(b.seen).toHaveLength(1));
    await vi.waitFor(() => expect(progress).toHaveLength(1));
    vi.advanceTimersByTime(10_000);
    await vi.waitFor(() => expect(progress).toHaveLength(2));
    vi.advanceTimersByTime(10_000);
    await vi.waitFor(() => expect(progress).toHaveLength(3));
    expect(progress.map((p) => p.progress)).toEqual([0, 10, 20]);
    for (const p of progress) expect(p.message).toContain('waiting for the login in the browser window');
    b.finish('Logged in.');
    const res = await call;
    expect(res.isError).toBeFalsy();
    vi.advanceTimersByTime(60_000);
    await new Promise((r) => setTimeout(r, 20));
    expect(progress).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
    await client.close();
  });

  it('the timer stops when the login throws too', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const source = fakeSource([makeRef('a')], {
      login: async () => {
        throw new Error('The Pinterest login timed out');
      },
    });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'login', arguments: { source: 'pinterest' } }, CallToolResultSchema, { onprogress: () => undefined });
    expect(res.isError).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await client.close();
  });

  it('without a progress token, sends no progress notification', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const b = blockingLogin();
    const ctx = await makeCtx({ sources: [b.source] });
    const client = await connect(ctx);
    const notes: unknown[] = [];
    client.fallbackNotificationHandler = async (n) => {
      notes.push(n);
    };
    const call = client.callTool({ name: 'login', arguments: { source: 'pinterest' } });
    await vi.waitFor(() => expect(b.seen).toHaveLength(1));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(30_000);
    b.finish('Logged in.');
    await call;
    expect(notes).toEqual([]);
    await client.close();
  });
});

describe('logout tool', () => {
  it('returns the Source id and its message', async () => {
    const { calls, source } = withLogout();
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'logout', arguments: { source: 'pinterest' } });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(content(res)[0]!.text!)).toEqual({
      source: 'pinterest',
      message: 'Logged out of Pinterest: deleted /x/pinterest.cookie. The next call is anonymous.',
    });
    expect(calls.logout).toBe(1);
    await client.close();
  });

  it('a path-like source is refused and logout never runs', async () => {
    const { calls, source } = withLogout();
    const client = await connect(await makeCtx({ sources: [source] }));
    for (const bad of ['../pinterest', '/tmp/x']) {
      const res = await client.callTool({ name: 'logout', arguments: { source: bad } });
      expect(res.isError).toBe(true);
      expect(content(res)[0]!.text).toContain('Unknown source');
    }
    expect(calls.logout).toBe(0);
    await client.close();
  });

  it('is marked destructive and not read-only, so a client asks before running it', async () => {
    const { source } = withLogout();
    const client = await connect(await makeCtx({ sources: [source] }));
    const tool = (await client.listTools()).tools.find((t) => t.name === 'logout');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    await client.close();
  });

  it('a Source without logout is refused', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a')])] }));
    const res = await client.callTool({ name: 'logout', arguments: { source: 'pinterest' } });
    expect(res.isError).toBe(true);
    expect(content(res)[0]!.text).toBe('pinterest has no login to log out of');
    await client.close();
  });
});

describe('notices', () => {
  it('every tool result ends with the notice, success or error', async () => {
    const source = fakeSource([makeRef('a')], { notice: () => 'expired' });
    const client = await connect(await makeCtx({ sources: [source] }));

    const ok = await client.callTool({ name: 'search', arguments: { query: 'cats' } });
    expect(ok.isError).toBeFalsy();
    const okc = content(ok);
    expect(okc.at(-1)).toEqual({ type: 'text', text: 'Notice: expired' });
    expect(() => JSON.parse(okc[0]!.text!)).not.toThrow();

    const bad = await client.callTool({ name: 'logout', arguments: { source: 'nope' } });
    expect(bad.isError).toBe(true);
    const badc = content(bad);
    expect(badc[0]!.text).toContain('Unknown source');
    expect(badc.at(-1)).toEqual({ type: 'text', text: 'Notice: expired' });
    await client.close();
  });

  it('no notice → content unchanged', async () => {
    const source = fakeSource([makeRef('a')], { notice: () => undefined });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'search', arguments: { query: 'cats' } });
    const c = content(res);
    expect(c.some((x) => x.text?.startsWith('Notice:'))).toBe(false);
    await client.close();
  });
});

describe('visual_search', () => {
  it('calls prepare before trusting the Capability', async () => {
    const source = fakeSource([makeRef('a')]);
    const base = source.capabilities();
    let prepared = 0;
    source.prepare = async () => {
      prepared++;
      source.capabilities = () => ({ ...base, visualSearch: true });
    };
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'visual_search', arguments: { ref: 'a' } });
    expect(res.isError).toBeFalsy();
    expect(prepared).toBeGreaterThan(0);
    expect(source.calls.visualSearch).toHaveLength(1);
    await client.close();
  });
});
