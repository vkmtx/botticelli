import { mkdir, readdir, readFile, stat, symlink } from 'node:fs/promises';
import { ConfigSchema } from '../../src/server/config.js';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sidecar } from '../../src/library/index.js';
import type { ServerContext } from '../../src/server/context.js';
import { cleanup, connect, fakeSource, makeCtx, makeRef, type FakeSource } from './helpers.js';

afterEach(cleanup);

interface SaveResult {
  board: string;
  saved: Array<{ input: string; stable: string; path: string; sidecarPath: string; bytes: number }>;
  failed: Array<{ input: string; error: string }>;
}

interface CallResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
}

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<CallResult> {
  return (await client.callTool({ name, arguments: args })) as CallResult;
}

const text = (r: CallResult) => r.content[0]?.text ?? '';
const json = <T>(r: CallResult) => JSON.parse(text(r)) as T;

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false
  );
}

/** A context whose last result is `#1 = a`, `#2 = b`, as if a search had just run. */
async function setup(keys = ['a', 'b']): Promise<{ ctx: ServerContext & { tmp: string }; source: FakeSource; client: Client }> {
  const refs = [...keys, 'c', 'd'].map((k) => makeRef(k));
  const source = fakeSource(refs);
  const ctx = await makeCtx({ sources: [source] });
  ctx.handles.number(refs.filter((r) => keys.includes(r.key)));
  return { ctx, source, client: await connect(ctx) };
}

describe('third-party input', () => {
  it('keeps a traversal board name inside the Library', async () => {
    const { ctx, client } = await setup();
    const r = await call(client, 'save', { refs: ['#1'], board: '../../etc' });
    expect(r.isError).toBeFalsy();
    const out = json<SaveResult>(r);
    expect(out.saved).toHaveLength(1);
    expect(path.dirname(out.saved[0]!.path)).toBe(path.join(ctx.root, 'etc'));
    expect(await exists(path.join(ctx.tmp, 'etc'))).toBe(false);
    expect(await exists(path.join(path.dirname(ctx.tmp), 'etc', path.basename(out.saved[0]!.path)))).toBe(false);
  });

  it('reports an off-CDN URL as failed and writes nothing', async () => {
    const { ctx, source, client } = await setup();
    const r = await call(client, 'save', { refs: ['https://evil.example/a.jpg'], board: 'x' });
    expect(r.isError).toBe(true);
    const out = json<SaveResult>(r);
    expect(out.saved).toEqual([]);
    expect(out.failed).toHaveLength(1);
    expect(out.failed[0]!.input).toBe('https://evil.example/a.jpg');
    expect(out.failed[0]!.error).toMatch(/not a pinterest CDN host/);
    expect(source.calls.fetchImage).toEqual([]);
    expect(await exists(ctx.root)).toBe(false);
  });

  it('refuses a board folder that is a symlink out of the Library', async () => {
    const { ctx, source, client } = await setup();
    const outside = path.join(ctx.tmp, 'outside');
    await mkdir(outside, { recursive: true });
    await mkdir(ctx.root, { recursive: true });
    await symlink(outside, path.join(ctx.root, 'warm-light'));
    const r = await call(client, 'save', { refs: ['#1', '#2'], board: 'Warm Light' });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/outside the library/);
    expect(await readdir(outside)).toEqual([]);
    expect(source.calls.fetchImage.filter((c) => c.size === 'original')).toEqual([]);
  });

  it('refuses save and moodboard when the default Library root is a symlink out of the project', async () => {
    const { ctx, source, client } = await setup();
    const outside = path.join(ctx.tmp, 'outside');
    await mkdir(outside, { recursive: true });
    await symlink(outside, ctx.root);
    const r = await call(client, 'save', { refs: ['#1'], board: 'x' });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/outside the library/);
    const m = await call(client, 'moodboard', { board: 'x' });
    expect(m.isError).toBe(true);
    expect(text(m)).toMatch(/outside the library/);
    expect(await readdir(outside)).toEqual([]);
    expect(source.calls.fetchImage).toEqual([]);
  });

  it('allows a symlinked Library root the user set explicitly in the config', async () => {
    const refs = [makeRef('a')];
    const source = fakeSource(refs);
    const base = await makeCtx();
    const target = path.join(base.tmp, 'real-library');
    const link = path.join(base.tmp, 'linked-library');
    await mkdir(target, { recursive: true });
    await symlink(target, link);
    const ctx = await makeCtx({ sources: [source], root: link, config: ConfigSchema.parse({ library: link }) });
    ctx.handles.number(refs);
    const client = await connect(ctx);
    const r = await call(client, 'save', { refs: ['#1'], board: 'x' });
    expect(r.isError).toBeFalsy();
    expect(json<SaveResult>(r).saved).toHaveLength(1);
    expect(await readdir(path.join(target, 'x'))).toHaveLength(2);
  });

  it('keeps going after one failure', async () => {
    const { ctx, client } = await setup();
    const r = await call(client, 'save', { refs: ['https://evil.example/a.jpg', '#1', '#9'], board: 'mix' });
    expect(r.isError).toBeFalsy();
    const out = json<SaveResult>(r);
    expect(out.saved.map((s) => s.input)).toEqual(['#1']);
    expect(out.failed.map((f) => f.input)).toEqual(['https://evil.example/a.jpg', '#9']);
    expect(out.failed[1]!.error).toMatch(/not in the last result/);
    expect(await readdir(path.join(ctx.root, 'mix'))).toHaveLength(2);
  });
});

describe('check-to-use', () => {
  it('saves the Ref behind a stable Handle even after the result is renumbered', async () => {
    const { ctx, client } = await setup();
    const first = json<SaveResult>(await call(client, 'save', { refs: ['#1'], board: 'b' }));
    const stable = first.saved[0]!.stable;
    expect(stable).toMatch(/^p:[0-9a-f]{4,}$/);

    // A new search replaces the last result: #1 now names `c`.
    ctx.handles.number([makeRef('c'), makeRef('d')]);
    const second = json<SaveResult>(await call(client, 'save', { refs: [stable], board: 'other' }));
    expect(second.saved).toHaveLength(1);
    const sidecar = JSON.parse(await readFile(second.saved[0]!.sidecarPath, 'utf8')) as Sidecar;
    expect(sidecar.ref.key).toBe('a');
  });
});

describe('deletion', () => {
  it('saving the same Ref twice returns the same path and writes no second copy', async () => {
    const { ctx, client } = await setup();
    const one = json<SaveResult>(await call(client, 'save', { refs: ['#1'], board: 'twice' }));
    const two = json<SaveResult>(await call(client, 'save', { refs: ['#1'], board: 'twice' }));
    expect(two.saved[0]!.path).toBe(one.saved[0]!.path);
    const files = await readdir(path.join(ctx.root, 'twice'));
    expect(files).toHaveLength(2);
    expect(files.some((f) => f.includes('-2'))).toBe(false);
  });
});

describe('repeat saves', () => {
  it('returns the existing file without downloading again, even when the CDN is down', async () => {
    const { client, source } = await setup();
    const one = json<SaveResult>(await call(client, 'save', { refs: ['#1'], board: 'again' }));
    const before = source.calls.fetchImage.length;
    source.fetchImage = async () => {
      throw new Error('CDN down');
    };
    const two = await call(client, 'save', { refs: ['#1'], board: 'again' });
    expect(two.isError).toBeFalsy();
    const out = json<SaveResult>(two);
    expect(out.failed).toEqual([]);
    expect(out.saved[0]!.path).toBe(one.saved[0]!.path);
    expect(out.saved[0]!.sidecarPath).toBe(one.saved[0]!.sidecarPath);
    expect(out.saved[0]!.bytes).toBe(one.saved[0]!.bytes);
    expect(source.calls.fetchImage).toHaveLength(before);
  });
});

describe('happy', () => {
  it('saves two Refs with palette and dhash, then writes the Moodboard', async () => {
    const { ctx, source, client } = await setup();
    const r = await call(client, 'save', { refs: ['#1', '#2'], board: 'Warm Light' });
    expect(r.isError).toBeFalsy();
    const out = json<SaveResult>(r);
    expect(out.board).toBe('Warm Light');
    expect(out.failed).toEqual([]);
    expect(out.saved.map((s) => s.input)).toEqual(['#1', '#2']);
    for (const s of out.saved) {
      expect(path.dirname(s.path)).toBe(path.join(ctx.root, 'warm-light'));
      expect(s.bytes).toBeGreaterThan(0);
      const sidecar = JSON.parse(await readFile(s.sidecarPath, 'utf8')) as Sidecar;
      expect(sidecar.palette?.length).toBeGreaterThan(0);
      expect(sidecar.palette?.every((h) => /^#[0-9a-f]{6}$/i.test(h))).toBe(true);
      expect(sidecar.dhash).toMatch(/^[0-9a-f]+$/);
    }
    expect(source.calls.fetchImage.filter((c) => c.size === 'original').map((c) => c.url)).toEqual([
      'https://i.example/a.jpg',
      'https://i.example/b.jpg',
    ]);

    const m = await call(client, 'moodboard', { board: 'Warm Light' });
    expect(m.isError).toBeFalsy();
    const mood = json<{ path: string; refs: number; palette: string[] }>(m);
    expect(mood.path.endsWith(path.join('warm-light', 'moodboard.html'))).toBe(true);
    expect(mood.refs).toBe(2);
    expect(mood.palette.length).toBeGreaterThan(0);
    expect(await exists(mood.path)).toBe(true);
  });

  it('refuses a Moodboard for an empty Board', async () => {
    const { client } = await setup();
    const m = await call(client, 'moodboard', { board: 'nothing here' });
    expect(m.isError).toBe(true);
    expect(text(m)).toMatch(/has no saved refs/);
  });

  it('lists save and moodboard', async () => {
    const { client } = await setup();
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['save', 'moodboard']));
  });
});
