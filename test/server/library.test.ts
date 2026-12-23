import { mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { ConfigSchema } from '../../src/server/config.js';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sidecar } from '../../src/library/index.js';
import { assertLibraryRoot, type ServerContext } from '../../src/server/context.js';
import type { LibrarySource } from '../../src/server/config.js';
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

  it('allows a symlinked Library root the user set in BOTTICELLI_LIBRARY', async () => {
    const refs = [makeRef('a')];
    const source = fakeSource(refs);
    const base = await makeCtx();
    const target = path.join(base.tmp, 'real-library');
    const link = path.join(base.tmp, 'linked-library');
    await mkdir(target, { recursive: true });
    await symlink(target, link);
    const project = path.join(base.tmp, 'project');
    await mkdir(project);
    const config = { ...ConfigSchema.parse({ library: link }), libraryOrigin: { source: 'env' as const, cwd: project } };
    const ctx = await makeCtx({ sources: [source], root: link, config });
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

describe('assertLibraryRoot — a library from the config file stays inside the project', () => {
  /** A project folder and a sibling folder outside it, both real temp dirs. */
  async function dirs(): Promise<{ tmp: string; project: string; outside: string }> {
    const { tmp } = await makeCtx();
    const project = path.join(tmp, 'project');
    const outside = path.join(tmp, 'outside');
    await mkdir(project);
    await mkdir(outside);
    return { tmp, project, outside };
  }

  /** A ctx whose Library is `library`, resolved against `cwd`, chosen by `source`. */
  async function ctxFor(source: LibrarySource, cwd: string, library?: string): Promise<ServerContext> {
    const config = { ...ConfigSchema.parse(library === undefined ? {} : { library }), libraryOrigin: { source, cwd } };
    return makeCtx({ config, root: path.resolve(cwd, library ?? 'refs') });
  }

  it('refuses an absolute path outside the project, and save writes nothing there', async () => {
    const { project, outside } = await dirs();
    const ctx = await ctxFor('file', project, outside);
    await expect(assertLibraryRoot(ctx)).rejects.toThrow(/BOTTICELLI_LIBRARY/);

    const refs = [makeRef('a')];
    const source = fakeSource(refs);
    const withSource = { ...ctx, sources: [source] };
    withSource.handles.number(refs);
    const r = await call(await connect(withSource), 'save', { refs: ['#1'], board: 'x' });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/BOTTICELLI_LIBRARY/);
    expect(await readdir(outside)).toEqual([]);
    expect(source.calls.fetchImage).toEqual([]);
  });

  it('refuses a ../ escape', async () => {
    const { project } = await dirs();
    await expect(assertLibraryRoot(await ctxFor('file', project, '../x'))).rejects.toThrow(/outside the project/);
  });

  it('allows a relative folder inside the project, existing or not', async () => {
    const { project } = await dirs();
    await expect(assertLibraryRoot(await ctxFor('file', project, 'lib'))).resolves.toBeUndefined();
    await expect(assertLibraryRoot(await ctxFor('file', project, 'a/b/c'))).resolves.toBeUndefined();
    await mkdir(path.join(project, 'made'));
    await expect(assertLibraryRoot(await ctxFor('file', project, 'made'))).resolves.toBeUndefined();
  });

  it('allows a library inside a project reached through a symlink', async () => {
    const { tmp, project } = await dirs();
    const alias = path.join(tmp, 'alias');
    await symlink(project, alias);
    await expect(assertLibraryRoot(await ctxFor('file', alias, 'lib'))).resolves.toBeUndefined();
  });

  it('refuses a folder inside the project that is a symlink to outside it', async () => {
    const { project, outside } = await dirs();
    await symlink(outside, path.join(project, 'lib'));
    await expect(assertLibraryRoot(await ctxFor('file', project, 'lib'))).rejects.toThrow(/outside the project/);
  });

  it('refuses a folder not made yet under a symlinked parent that leaves the project', async () => {
    const { project, outside } = await dirs();
    await symlink(outside, path.join(project, 'linked'));
    await expect(assertLibraryRoot(await ctxFor('file', project, 'linked/new/lib'))).rejects.toThrow(/outside the project/);
  });

  it('refuses a library set by hand with no recorded origin when it leaves the working directory', async () => {
    const { outside } = await dirs();
    const ctx = await makeCtx({ config: ConfigSchema.parse({ library: outside }), root: outside });
    await expect(assertLibraryRoot(ctx)).rejects.toThrow(/BOTTICELLI_LIBRARY/);
  });

  it('allows BOTTICELLI_LIBRARY outside the project, and a symlinked one', async () => {
    const { tmp, project, outside } = await dirs();
    await expect(assertLibraryRoot(await ctxFor('env', project, outside))).resolves.toBeUndefined();
    await expect(assertLibraryRoot(await ctxFor('env', project, '../outside'))).resolves.toBeUndefined();
    const link = path.join(tmp, 'link');
    await symlink(outside, link);
    await expect(assertLibraryRoot(await ctxFor('env', project, link))).resolves.toBeUndefined();
    await symlink(outside, path.join(project, 'inner-link'));
    await expect(assertLibraryRoot(await ctxFor('env', project, 'inner-link'))).resolves.toBeUndefined();
  });

  it('still refuses a default refs folder that is a symlink, even to inside the project', async () => {
    const { project, outside } = await dirs();
    await symlink(outside, path.join(project, 'refs'));
    await expect(assertLibraryRoot(await ctxFor('default', project))).rejects.toThrow(/outside the library.*BOTTICELLI_LIBRARY/);

    const other = (await dirs()).project;
    await mkdir(path.join(other, 'real'));
    await symlink(path.join(other, 'real'), path.join(other, 'refs'));
    await expect(assertLibraryRoot(await ctxFor('default', other))).rejects.toThrow(/symlink/);
  });

  it('allows the default refs folder, made or not', async () => {
    const { project } = await dirs();
    await expect(assertLibraryRoot(await ctxFor('default', project))).resolves.toBeUndefined();
    await mkdir(path.join(project, 'refs'));
    await expect(assertLibraryRoot(await ctxFor('default', project))).resolves.toBeUndefined();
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

describe('library', () => {
  interface Board {
    board: string;
    refs: number;
  }
  interface Saved {
    stable: string;
    title?: string;
    path: string;
    savedAt: string;
    palette?: string[];
  }
  interface Listed {
    board: string;
    total: number;
    refs: Saved[];
    next?: number;
  }

  /** A second session over the same Library: nothing of the first one's Handles is left. */
  async function laterSession(root: string) {
    const source = fakeSource([]);
    const ctx = await makeCtx({ sources: [source], root });
    // makeCtx's config has no origin, so the root must sit in the folder that counts as the project.
    ctx.config.libraryOrigin = { source: 'env', cwd: ctx.tmp };
    return { source, ctx, client: await connect(ctx) };
  }

  it('lists the Boards with how many Refs each holds, and an empty Library is not an error', async () => {
    const { client } = await setup();
    expect(json<{ boards: Board[] }>(await call(client, 'library', {}))).toEqual({ boards: [] });
    await call(client, 'save', { refs: ['#1', '#2'], board: 'Warm Light' });
    await call(client, 'save', { refs: ['#1'], board: 'type' });
    expect(json<{ boards: Board[] }>(await call(client, 'library', {}))).toEqual({
      boards: [
        { board: 'Warm Light', refs: 2 },
        { board: 'type', refs: 1 },
      ],
    });
  });

  it('a later session finds the saved Refs, newest first, and their Handles work', async () => {
    const first = await setup();
    await call(first.client, 'save', { refs: ['#1', '#2'], board: 'Warm Light' });

    const { client, source } = await laterSession(first.ctx.root);
    const out = json<Listed>(await call(client, 'library', { board: 'warm light' }));
    expect(out).toMatchObject({ board: 'Warm Light', total: 2 });
    expect(out.refs.map((r) => r.title)).toEqual(['b', 'a']);
    expect(await exists(out.refs[0]!.path)).toBe(true);
    expect(out.refs[0]!.savedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(out.refs[0]!.palette!.length).toBeGreaterThan(0);

    const refs = out.refs.map((r) => r.stable);
    expect((await call(client, 'look', { refs })).isError).toBeFalsy();
    expect(source.calls.fetchImage).toHaveLength(2);
  });

  it('pages with limit and offset', async () => {
    const { client } = await setup();
    await call(client, 'save', { refs: ['#1', '#2'], board: 'x' });
    const one = json<Listed>(await call(client, 'library', { board: 'x', limit: 1 }));
    expect([one.refs.map((r) => r.title), one.next]).toEqual([['b'], 1]);
    const two = json<Listed>(await call(client, 'library', { board: 'x', limit: 1, offset: one.next }));
    expect([two.refs.map((r) => r.title), two.next]).toEqual([['a'], undefined]);
  });

  it('does not renumber the last result, and writes nothing', async () => {
    const { ctx, client } = await setup();
    await call(client, 'save', { refs: ['#2'], board: 'x' });
    const before = await readdir(ctx.root, { recursive: true });
    await call(client, 'library', { board: 'x' });
    expect(json<{ key: string }>(await call(client, 'get', { ref: '#1' })).key).toBe('a');
    expect(await readdir(ctx.root, { recursive: true })).toEqual(before);
  });

  it('an unknown Board is refused with the ones there are', async () => {
    const { client } = await setup();
    await call(client, 'save', { refs: ['#1'], board: 'Warm Light' });
    const r = await call(client, 'library', { board: 'nope' });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe('There is no Board "nope" in the Library. It has: Warm Light');
  });

  it('skips a Sidecar a cloned project tampered with, and never leaves the Library', async () => {
    const { ctx, client } = await setup();
    await call(client, 'save', { refs: ['#1', '#2'], board: 'x' });
    const dir = path.join(ctx.root, 'x');
    const [sidecar] = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
    await writeFile(path.join(dir, sidecar!), JSON.stringify({ ref: { source: 1, key: {}, title: ['x'] }, file: '../../../etc/passwd' }));
    const out = json<Listed>(await call(client, 'library', { board: 'x' }));
    expect(out.refs.map((r) => r.title)).toEqual(['b']);
    expect(out.refs.every((r) => path.dirname(r.path) === dir)).toBe(true);
    expect((await call(client, 'library', { board: '../..' })).isError).toBe(true);
  });

  it('refuses a Library root a cloned project moved outside, like save does', async () => {
    const { ctx, client } = await setup();
    ctx.config.library = '/etc';
    ctx.config.libraryOrigin = { source: 'file', cwd: ctx.tmp };
    ctx.root = '/etc';
    const r = await call(client, 'library', {});
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('outside the project folder');
  });
});
