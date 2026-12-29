import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import { assertInside, boardSlug, libraryRoot } from '../../src/library/paths.js';

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-paths-')));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('libraryRoot', () => {
  it('defaults to <cwd>/refs', () => {
    expect(libraryRoot({ cwd: '/work/project' })).toBe(path.resolve('/work/project', 'refs'));
  });
  it('uses the configured path, resolved to absolute', () => {
    expect(libraryRoot({ cwd: '/work/project', configured: 'inspo/library' })).toBe(
      path.resolve('/work/project', 'inspo/library')
    );
    expect(libraryRoot({ cwd: '/work/project', configured: '/abs/refs' })).toBe(path.resolve('/abs/refs'));
  });
});

describe('boardSlug', () => {
  it('lowercases, collapses unsafe runs to a dash and trims dashes', () => {
    expect(boardSlug('  Moody Interiors!! ')).toBe('moody-interiors');
    expect(boardSlug('a/b\\c..d')).toBe('a-b-c-d');
    expect(boardSlug('keep_under-score')).toBe('keep_under-score');
  });
  it('makes one dash of a run of punctuation, spaces and dashes', () => {
    const names = ['Black & White', 'UI, mobile', 'Posters (70s)', 'a - b', 'a -- b', 'a_-_b'];
    expect(names.map(boardSlug)).toEqual(['black-white', 'ui-mobile', 'posters-70s', 'a-b', 'a-b', 'a_-_b']);
    expect(boardSlug('A & 日本')).toMatch(/^a-[0-9a-f]{8}$/);
    // The dashes that go away do not count towards the 60 characters either.
    expect(boardSlug(`${'a'.repeat(29)} & ${'b'.repeat(30)}`)).toBe(`${'a'.repeat(29)}-${'b'.repeat(30)}`);
  });
  it('applies NFKC before filtering', () => {
    expect(boardSlug('ＡＢＣ １２３')).toBe('abc-123');
  });
  it('caps at 60 characters without a trailing dash', () => {
    const slug = boardSlug(`${'a'.repeat(59)} ${'b'.repeat(20)}`);
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
    expect(boardSlug('x'.repeat(100))).toHaveLength(60);
  });
  it('refuses a name with nothing usable left', () => {
    expect(() => boardSlug('')).toThrow(RefusedError);
    expect(() => boardSlug('...')).toThrow(RefusedError);
    expect(() => boardSlug('../')).toThrow(RefusedError);
    expect(() => boardSlug('?!—')).toThrow(RefusedError);
  });
  it('reduces accented letters to their base letter, however they are encoded', () => {
    expect(boardSlug('Ação')).toBe('acao');
    expect(boardSlug('Ação'.normalize('NFD'))).toBe('acao');
    expect(boardSlug('Ícones de Café')).toBe('icones-de-cafe');
  });
  it('adds a stable hash when letters, digits or symbols are lost', () => {
    expect(boardSlug('日本 2026')).toMatch(/^2026-[0-9a-f]{8}$/);
    expect(boardSlug('日本 2026')).toBe(boardSlug('日本 2026'));
    expect(boardSlug('日本 2026')).not.toBe(boardSlug('中国 2026'));
    expect(boardSlug('ポスター')).toMatch(/^board-[0-9a-f]{8}$/);
    expect(boardSlug('ガ')).not.toBe(boardSlug('カ'));
    expect(boardSlug('ガ')).toBe(boardSlug('ガ'.normalize('NFD')));
    expect(boardSlug('🐱')).not.toBe(boardSlug('🐶'));
    expect(boardSlug('Straße')).toMatch(/^stra-e-[0-9a-f]{8}$/);
    const [a, b] = [boardSlug('x'.repeat(100)), boardSlug('x'.repeat(101))];
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(60);
  });
  it('is pinned: a changed hash would lose the folder of a saved Board', () => {
    expect(boardSlug('日本 2026')).toBe('2026-2309553b');
  });
  it.each(['con', 'PRN', 'aux', 'Nul', 'com1', 'COM¹', 'lpt9'])('gives the Windows device name %s a suffix', (name) => {
    expect(boardSlug(name)).toMatch(/^[a-z]{3}\d?-[0-9a-f]{8}$/);
    expect(boardSlug(`${name} x`)).toMatch(/^[a-z]{3}\d?-x$/);
  });
  it('refuses an oversized name at once, before any work that grows with its length', () => {
    const started = performance.now();
    expect(() => boardSlug(`a${'-'.repeat(200_000)}a`)).toThrow(/200002 characters/);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('assertInside', () => {
  it('accepts the root and paths below it, existing or not', async () => {
    const root = path.join(tmp, 'refs');
    await mkdir(path.join(root, 'board'), { recursive: true });
    expect(() => assertInside(root, root)).not.toThrow();
    expect(() => assertInside(root, path.join(root, 'board'))).not.toThrow();
    expect(() => assertInside(root, path.join(root, 'new', 'deep', 'file.jpg'))).not.toThrow();
  });
  it('accepts a path under a file: it is inside, and fails later with its own error', async () => {
    await writeFile(path.join(tmp, 'file'), '');
    expect(() => assertInside(tmp, path.join(tmp, 'file', 'child'))).not.toThrow();
  });
  it('accepts a root that does not exist yet', () => {
    const root = path.join(tmp, 'missing-root');
    expect(() => assertInside(root, path.join(root, 'board'))).not.toThrow();
  });
  it('refuses .. traversal', async () => {
    const root = path.join(tmp, 'refs');
    await mkdir(root);
    expect(() => assertInside(root, path.join(root, '..', 'x'))).toThrow(RefusedError);
    expect(() => assertInside(root, '../x')).toThrow(RefusedError);
  });
  it('refuses absolute paths outside the root, including a sibling with the same prefix', async () => {
    const root = path.join(tmp, 'refs');
    await mkdir(root);
    expect(() => assertInside(root, '/etc/passwd')).toThrow(RefusedError);
    expect(() => assertInside(root, path.join(tmp, 'refs-evil', 'a.jpg'))).toThrow(RefusedError);
  });
  it('refuses a symlinked directory that escapes the root', async () => {
    const root = path.join(tmp, 'refs');
    const outside = path.join(tmp, 'outside');
    await mkdir(root);
    await mkdir(outside);
    await symlink(outside, path.join(root, 'sneaky'));
    expect(() => assertInside(root, path.join(root, 'sneaky'))).toThrow(RefusedError);
    expect(() => assertInside(root, path.join(root, 'sneaky', 'file.jpg'))).toThrow(RefusedError);
  });
  it('refuses a dangling symlink', async () => {
    const root = path.join(tmp, 'refs');
    await mkdir(root);
    await symlink(path.join(tmp, 'nowhere'), path.join(root, 'dangling'));
    expect(() => assertInside(root, path.join(root, 'dangling', 'a.jpg'))).toThrow(RefusedError);
  });
  it('accepts a symlink that stays inside the root, and a symlinked root', async () => {
    const root = path.join(tmp, 'refs');
    await mkdir(path.join(root, 'real'), { recursive: true });
    await symlink(path.join(root, 'real'), path.join(root, 'alias'));
    expect(() => assertInside(root, path.join(root, 'alias', 'a.jpg'))).not.toThrow();
    const linkedRoot = path.join(tmp, 'linked-root');
    await symlink(root, linkedRoot);
    expect(() => assertInside(linkedRoot, path.join(linkedRoot, 'real', 'a.jpg'))).not.toThrow();
  });
});
