import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_FILE, ConfigSchema, loadConfig } from '../../src/server/config.js';

let cwd: string;
beforeEach(async () => {
  // A BOTTICELLI_LIBRARY exported in the developer's shell must not leak into the file-only cases.
  vi.stubEnv('BOTTICELLI_LIBRARY', '');
  cwd = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-config-')));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(cwd, { recursive: true, force: true });
});

const writeConfig = (body: string) => writeFile(path.join(cwd, CONFIG_FILE), body);

describe('loadConfig — third-party input', () => {
  it('resolves a relative library outside cwd to an absolute path and marks it as from the file', async () => {
    // Loading does not refuse it: assertLibraryRoot does, before anything is written.
    await writeConfig(JSON.stringify({ library: '../elsewhere' }));
    const { config, root } = await loadConfig(cwd);
    expect(config.library).toBe('../elsewhere');
    expect(path.isAbsolute(root)).toBe(true);
    expect(root).toBe(path.resolve(cwd, '../elsewhere'));
    expect(config.libraryOrigin).toEqual({ source: 'file', cwd });
  });

  it('refuses libraryOrigin written in the file (only loadConfig sets it)', async () => {
    await writeConfig(JSON.stringify({ libraryOrigin: { source: 'env', cwd: '/' } }));
    await expect(loadConfig(cwd)).rejects.toThrow(/^botticelli\.config\.json: .*libraryOrigin/);
  });

  it('reports invalid JSON by position only, never quoting the file', async () => {
    await writeConfig('{"cookie": _pinterest_sess=SECRETVALUE123}');
    const err = await loadConfig(cwd).then(
      () => undefined,
      (e: Error) => e
    );
    expect(err?.message).toMatch(/invalid JSON/);
    expect(err?.message).not.toMatch(/SECRET|_pinterest/);
  });

  it('points at the line and column of a syntax error', async () => {
    await writeConfig('{\n  "library": "x",\n}');
    const err = await loadConfig(cwd).then(
      () => undefined,
      (e: Error) => e
    );
    expect(err?.message).toBe(`${CONFIG_FILE}: invalid JSON at line 3, column 1`);
  });

  it('rejects an unknown top-level key and names it', async () => {
    await writeConfig(JSON.stringify({ cookie: 'x' }));
    await expect(loadConfig(cwd)).rejects.toThrow(/botticelli\.config\.json: .*cookie/);
  });

  it('rejects an unknown nested key (strict at every level)', async () => {
    await writeConfig(JSON.stringify({ filters: { token: 'x' } }));
    await expect(loadConfig(cwd)).rejects.toThrow(/botticelli\.config\.json: filters: .*token/);
  });

  it('rejects filters.minWidth -1 with its dotted path', async () => {
    await writeConfig(JSON.stringify({ filters: { minWidth: -1 } }));
    await expect(loadConfig(cwd)).rejects.toThrow(/^botticelli\.config\.json: filters\.minWidth: /);
  });

  it('rejects search.limit over 100', async () => {
    await writeConfig(JSON.stringify({ search: { limit: 101 } }));
    await expect(loadConfig(cwd)).rejects.toThrow(/^botticelli\.config\.json: search\.limit: /);
  });

  it('rejects an empty library string', async () => {
    await writeConfig(JSON.stringify({ library: '' }));
    await expect(loadConfig(cwd)).rejects.toThrow(/^botticelli\.config\.json: library: /);
  });

  it('rejects bad JSON naming the file', async () => {
    await writeConfig('{ "library": ');
    await expect(loadConfig(cwd)).rejects.toThrow(/^botticelli\.config\.json: /);
  });

  it('rejects a JSON array at the top level', async () => {
    await writeConfig('[]');
    await expect(loadConfig(cwd)).rejects.toThrow(/^botticelli\.config\.json: /);
  });
});

describe('loadConfig — happy', () => {
  it('uses all defaults when the file is missing', async () => {
    const { config, root } = await loadConfig(cwd);
    expect(config).toEqual({ filters: {}, search: { limit: 24 }, libraryOrigin: { source: 'default', cwd } });
    expect(root).toBe(path.join(cwd, 'refs'));
  });

  it('parses a full file', async () => {
    await writeConfig(
      JSON.stringify({
        library: 'lib',
        filters: { minWidth: 600, orientation: 'portrait', excludeLowRes: false, media: 'image', blockDomains: ['a.com'] },
        search: { limit: 50 },
      })
    );
    const { config, root } = await loadConfig(cwd);
    expect(config.filters).toEqual({
      minWidth: 600,
      orientation: 'portrait',
      excludeLowRes: false,
      media: 'image',
      blockDomains: ['a.com'],
    });
    expect(config.search.limit).toBe(50);
    expect(root).toBe(path.join(cwd, 'lib'));
  });

  it('fills search.limit when search is given empty', () => {
    expect(ConfigSchema.parse({ search: {} })).toEqual({ filters: {}, search: { limit: 24 } });
  });
});

describe('loadConfig — BOTTICELLI_LIBRARY', () => {
  it('sets the library from the environment when the file has none', async () => {
    // A truly absolute path (with its drive on Windows), so resolving against cwd leaves it as is.
    const abs = path.join(tmpdir(), 'botticelli-env-library');
    const { config, root } = await loadConfig(cwd, { BOTTICELLI_LIBRARY: abs });
    expect(root).toBe(abs);
    expect(config.library).toBe(abs);
    expect(config.libraryOrigin).toEqual({ source: 'env', cwd });
  });

  it('wins over library in the file', async () => {
    await writeConfig(JSON.stringify({ library: 'from-file' }));
    const { config, root } = await loadConfig(cwd, { BOTTICELLI_LIBRARY: 'from-env' });
    expect(root).toBe(path.join(cwd, 'from-env'));
    expect(config.libraryOrigin).toEqual({ source: 'env', cwd });
  });

  it('resolves a relative value against cwd', async () => {
    const { root } = await loadConfig(cwd, { BOTTICELLI_LIBRARY: '../shared' });
    expect(root).toBe(path.resolve(cwd, '../shared'));
  });

  it('treats an empty value as unset', async () => {
    const { config, root } = await loadConfig(cwd, { BOTTICELLI_LIBRARY: '' });
    expect(config.library).toBeUndefined();
    expect(config.libraryOrigin?.source).toBe('default');
    expect(root).toBe(path.join(cwd, 'refs'));
  });

  it('ignores the variable when no env is passed (reads process.env only by default)', async () => {
    const { root } = await loadConfig(cwd, {});
    expect(root).toBe(path.join(cwd, 'refs'));
  });
});
