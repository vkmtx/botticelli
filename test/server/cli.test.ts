import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/server/cli.js';
import { fakeSource, makeRef } from './helpers.js';

function deps(logout?: () => Promise<string>) {
  const calls = { logout: 0 };
  const out: string[] = [];
  const err: string[] = [];
  const source = fakeSource([makeRef('a')], {
    ...(logout
      ? {
          logout: async () => {
            calls.logout++;
            return logout();
          },
        }
      : {}),
  });
  return { calls, out, err, deps: { sources: [source], out: (s: string) => out.push(s), err: (s: string) => err.push(s) } };
}

describe('runCli', () => {
  it('no subcommand → undefined, so the server starts', async () => {
    const d = deps(async () => 'bye');
    expect(await runCli([], d.deps)).toBeUndefined();
    expect(await runCli(['--stdio'], d.deps)).toBeUndefined();
    expect(d.calls.logout).toBe(0);
  });

  it('logout pinterest → 0 and the message on out', async () => {
    const d = deps(async () => 'Logged out of Pinterest: deleted /x/pinterest.cookie. The next call is anonymous.');
    expect(await runCli(['logout', 'pinterest'], d.deps)).toBe(0);
    expect(d.out).toEqual(['Logged out of Pinterest: deleted /x/pinterest.cookie. The next call is anonymous.']);
    expect(d.err).toEqual([]);
    expect(d.calls.logout).toBe(1);
  });

  it('logout without a source → 2 and the usage naming the Sources', async () => {
    const d = deps(async () => 'bye');
    expect(await runCli(['logout'], d.deps)).toBe(2);
    expect(d.err.join('\n')).toContain('Usage: botticelli logout <source>. Sources: pinterest');
    expect(d.calls.logout).toBe(0);
  });

  it('a path-like or unknown source → 2, nothing called', async () => {
    for (const bad of ['../x', '/tmp/x', 'Pinterest', 'pinterest/', ' pinterest']) {
      const d = deps(async () => 'bye');
      expect(await runCli(['logout', bad], d.deps)).toBe(2);
      expect(d.calls.logout).toBe(0);
      expect(d.out).toEqual([]);
    }
  });

  it('a Source without logout → 1, refused', async () => {
    const d = deps();
    expect(await runCli(['logout', 'pinterest'], d.deps)).toBe(1);
    expect(d.err.join('\n')).toContain('pinterest has no login to log out of');
  });

  it('a throwing logout → 1 with the message only', async () => {
    const d = deps(async () => {
      const e = new Error('/x/pinterest.cookie is not a file; nothing was deleted');
      e.stack = 'STACK-SECRET';
      throw e;
    });
    expect(await runCli(['logout', 'pinterest'], d.deps)).toBe(1);
    expect(d.err).toEqual(['/x/pinterest.cookie is not a file; nothing was deleted']);
  });
});
