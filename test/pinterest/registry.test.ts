import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRegistry, type Candidate } from '../../src/sources/pinterest/registry.js';
import defaults from '../../src/sources/pinterest/endpoints.default.json' with { type: 'json' };
import { tmpFile } from './helpers.js';

const A: Candidate = { resource: 'OldResource', handler: 'www/pin/[id].js', sourceUrl: '/pin/{pin}/', options: { pin_id: '{pin}' } };
const B: Candidate = { resource: 'NewResource', handler: 'www/pin/[id].js', sourceUrl: '/pin/{pin}/', options: { pin: '{pin}' } };
const HUNTED: Candidate = { resource: 'HuntedResource', handler: 'www/pin/[id].js', sourceUrl: '/pin/{pin}/', options: { pin: '{pin}' } };

describe('registry', () => {
  it('with nothing learned, candidates come in the bundled order', () => {
    const reg = createRegistry({ defaults: { related: [A, B] }, file: tmpFile() });
    expect(reg.candidates('related')).toEqual([A, B]);
    expect(reg.candidates('unknown')).toEqual([]);
  });

  it('a promoted candidate comes first, also for the next process reading the same file', () => {
    const file = tmpFile();
    createRegistry({ defaults: { related: [A, B] }, file }).promote('related', B);
    expect(createRegistry({ defaults: { related: [A, B] }, file }).candidates('related')).toEqual([B, A]);
  });

  it('a candidate learned outside the defaults is tried first, without duplicates', () => {
    const reg = createRegistry({ defaults: { related: [A, B] }, file: tmpFile() });
    reg.promote('related', HUNTED);
    reg.promote('related', HUNTED);
    expect(reg.candidates('related')).toEqual([HUNTED, A, B]);
  });

  it('an unreadable learned file falls back to the defaults', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{not json');
    expect(createRegistry({ defaults: { related: [A, B] }, file }).candidates('related')).toEqual([A, B]);
  });

  it('a learned file with the wrong shape falls back to the defaults', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ related: 'nope', pin: [null, { resource: 1 }] }));
    const reg = createRegistry({ defaults: { related: [A], pin: [B] }, file });
    expect(reg.candidates('related')).toEqual([A]);
    expect(reg.candidates('pin')).toEqual([B]);
  });

  it('a failed write logs to stderr and never throws', () => {
    const dir = path.dirname(path.dirname(tmpFile()));
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'a file where a directory is needed');
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      const reg = createRegistry({ defaults: { related: [A, B] }, file: path.join(blocker, 'endpoints.json') });
      expect(() => reg.promote('related', B)).not.toThrow();
      expect(write).toHaveBeenCalled();
      // still promoted in memory
      expect(reg.candidates('related')[0]).toEqual(B);
    } finally {
      write.mockRestore();
    }
  });

  it.skipIf(process.platform === 'win32')('writes the learned file owner-only (0600), also over an older 0644 file', () => {
    const file = tmpFile();
    createRegistry({ defaults: { related: [A, B] }, file }).promote('related', B);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    fs.chmodSync(file, 0o644);
    createRegistry({ defaults: { related: [A, B] }, file }).promote('related', HUNTED);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('two processes on one file keep what each other learned', () => {
    const file = tmpFile();
    const one = createRegistry({ defaults: {}, file });
    const two = createRegistry({ defaults: {}, file });
    one.promote('search', A);
    two.promote('board', B);
    one.promote('search', HUNTED);
    two.promote('search', B);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ search: [B, HUNTED, A], board: [B] });
    // each one goes on with what it learned itself
    expect(one.candidates('board')).toEqual([]);
  });

  it('an entry removed from the file by hand does not come back with the next promotion', () => {
    const file = tmpFile();
    const reg = createRegistry({ defaults: {}, file });
    reg.promote('search', A);
    fs.rmSync(file);
    reg.promote('board', B);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ board: [B] });
  });

  // Windows does not let a file that is open be replaced
  it.skipIf(process.platform === 'win32')('the file is replaced whole, never written in place, and nothing else is left in the folder', () => {
    const file = tmpFile();
    createRegistry({ defaults: {}, file }).promote('search', A);
    const reader = fs.openSync(file, 'r'); // a process that is reading while another one saves
    try {
      createRegistry({ defaults: {}, file }).promote('board', B);
      expect(JSON.parse(fs.readFileSync(reader, 'utf8'))).toEqual({ search: [A] });
    } finally {
      fs.closeSync(reader);
    }
    expect(fs.readdirSync(path.dirname(file))).toEqual([path.basename(file)]);
  });

  it('a save that fails leaves the old file and no temporary one', () => {
    const file = tmpFile();
    fs.mkdirSync(file, { recursive: true }); // a folder where the file goes: the rename fails
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      createRegistry({ defaults: {}, file }).promote('search', A);
      expect(write).toHaveBeenCalled();
      expect(fs.readdirSync(path.dirname(file))).toEqual([path.basename(file)]);
    } finally {
      write.mockRestore();
    }
  });

  it.skipIf(process.platform === 'win32')('a symlinked file stays a link, and its target gets the new content', () => {
    const file = tmpFile();
    const target = tmpFile('dotfiles.json');
    for (const f of [file, target]) fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(target, '{}');
    fs.symlinkSync(target, file);
    createRegistry({ defaults: {}, file }).promote('search', A);
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ search: [A] });
  });

  it.skipIf(process.platform === 'win32')('a link whose target does not exist yet stays a link, and the target is created', () => {
    const file = tmpFile();
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    // relative links, one after the other, into a folder that is not there either
    fs.symlinkSync('second.json', file);
    fs.symlinkSync(path.join('dotfiles', 'endpoints.json'), path.join(dir, 'second.json'));
    createRegistry({ defaults: {}, file }).promote('search', A);
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    expect(fs.lstatSync(path.join(dir, 'second.json')).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'dotfiles', 'endpoints.json'), 'utf8'))).toEqual({ search: [A] });
  });

  it.skipIf(process.platform === 'win32')('a link through a linked folder saves where the system reads it, and one that never ends fails', () => {
    const file = tmpFile();
    const dir = path.dirname(file);
    fs.mkdirSync(path.join(dir, 'far', 'away'), { recursive: true });
    fs.symlinkSync(path.join('far', 'away'), path.join(dir, 'sub'));
    // `..` after a linked folder is the parent of where that folder really is
    fs.symlinkSync(['sub', '..', 'endpoints.json'].join('/'), file);
    createRegistry({ defaults: {}, file }).promote('search', A);
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'far', 'endpoints.json'), 'utf8'))).toEqual({ search: [A] });
    expect(createRegistry({ defaults: {}, file }).candidates('search')).toEqual([A]);
  });

  it.skipIf(process.platform === 'win32')('a link that leads back to itself is left alone, and the failed save is logged', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(file, file);
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      expect(() => createRegistry({ defaults: {}, file }).promote('search', A)).not.toThrow();
      expect(write).toHaveBeenCalled();
      expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    } finally {
      write.mockRestore();
    }
  });

  it('BOTTICELLI_ENDPOINTS_FILE decides the default location', () => {
    const file = tmpFile();
    vi.stubEnv('BOTTICELLI_ENDPOINTS_FILE', file);
    try {
      createRegistry({ defaults: { related: [A, B] } }).promote('related', B);
      expect(fs.existsSync(file)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('bundled endpoints', () => {
  it('cover the six capabilities, related keeps its fallback second', () => {
    expect(Object.keys(defaults)).toEqual(['search', 'related', 'visual_search', 'pin', 'board_info', 'board']);
    expect(defaults.related.map((c) => c.resource)).toEqual(['RelatedPinFeedResource', 'RelatedModulesResource']);
  });
});
