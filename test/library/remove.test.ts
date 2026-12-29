import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { Ref } from '../../src/core/types.js';
import { listBoard, listBoards, noteRef, removeRef, saveRef } from '../../src/library/store.js';

let tmp: string;
let root: string;
let dir: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-remove-')));
  root = path.join(tmp, 'refs');
  dir = path.join(root, 'b');
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const makeRef = (key: string): Ref => ({ source: 'pinterest', key, imageUrl: `https://i.example/${key}.jpg` });
const save = (key: string, over: { board?: string; note?: string } = {}) =>
  saveRef({
    root,
    board: over.board ?? 'b',
    ref: makeRef(key),
    image: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg', url: `https://i.example/${key}.jpg` },
    ...(over.note === undefined ? {} : { note: over.note }),
  });
const remove = (target: string | Ref, board = 'b') => removeRef({ root, board, target });
const keys = async (board = 'b') => (await listBoard(root, board)).map((s) => s.ref.key);
const readJson = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
/** Changes index.json by hand, the way a cloned project could ship it. */
async function listFiles(...files: string[]) {
  const file = path.join(root, 'index.json');
  const index = await readJson(file);
  index.boards.b.files = files;
  await writeFile(file, JSON.stringify(index));
}

describe('removeRef', () => {
  it.each([
    ['the ref', () => makeRef('b')],
    ['its file name', () => '02_b.jpg'],
    ['its path', () => path.join(dir, '02_b.jpg')],
  ])('by %s, deletes the image, the Sidecar and the entry, and nothing else', async (_what, target) => {
    for (const key of ['a', 'b', 'c']) await save(key);
    await writeFile(path.join(dir, 'moodboard.html'), 'page');
    const gone = await remove(target());
    expect(gone).toMatchObject({ board: 'b', path: path.join(dir, '02_b.jpg'), sidecar: { ref: { key: 'b' } } });
    expect(await readdir(dir)).toEqual(['01_a.jpg', '01_a.jpg.json', '03_c.jpg', '03_c.jpg.json', 'moodboard.html']);
    expect((await listBoards(root))[0]!.files).toEqual(['01_a.jpg', '03_c.jpg']);
    expect((await readdir(root)).sort()).toEqual(['b', 'index.json']);
    expect(path.basename((await save('d')).path)).toBe('04_d.jpg');
  });

  it('keeps the folder of a Board that has nothing left', async () => {
    await save('a');
    await remove('01_a.jpg');
    expect(await readdir(dir)).toEqual([]);
    expect(await listBoards(root)).toEqual([{ slug: 'b', name: 'b', files: [] }]);
  });

  it('touches only the Board it was given', async () => {
    await save('a');
    await save('a', { board: 'other' });
    await remove(makeRef('a'), 'other');
    expect([await keys(), await keys('other')]).toEqual([['a'], []]);
  });

  it('refuses a second removal and leaves the rest alone', async () => {
    await save('a');
    await save('b');
    await remove('01_a.jpg');
    for (const again of ['01_a.jpg', makeRef('a')]) await expect(remove(again)).rejects.toThrow(/is not in the Board "b"/);
    expect(await keys()).toEqual(['b']);
  });

  it('refuses a Board there is not, and makes no folder for it', async () => {
    await save('a');
    await expect(remove('01_a.jpg', 'nope')).rejects.toThrow('There is no Board "nope" in the Library');
    expect((await readdir(root)).sort()).toEqual(['b', 'index.json']);
  });

  it.each(['../index.json', '..', '.', '', 'index.json', '01_a.jpg.json', '../b/01_a.jpg', './01_a.jpg', 'b/01_a.jpg', 'moodboard.html'])(
    'refuses %j, which is not a listed image',
    async (target) => {
      await save('a');
      await writeFile(path.join(dir, 'moodboard.html'), 'page');
      const before = await readdir(root, { recursive: true });
      await expect(remove(target)).rejects.toThrow(RefusedError);
      expect(await readdir(root, { recursive: true })).toEqual(before);
    }
  );

  it('two at a time both leave the index', async () => {
    for (const key of ['a', 'b', 'c']) await save(key);
    await Promise.all([remove(makeRef('a')), remove(makeRef('c')), save('d')]);
    expect(await keys()).toEqual(['b', 'd']);
  });

  it('waits for the lock like a save does', async () => {
    await save('a');
    await writeFile(path.join(root, 'index.lock'), JSON.stringify({ pid: process.pid, host: hostname() }));
    await expect(removeRef({ root, board: 'b', target: '01_a.jpg', lockWaitMs: 50 })).rejects.toThrow(/Another process/);
    expect(await readdir(dir)).toHaveLength(2);
  });

  it('drops the entry of an image that was already deleted by hand', async () => {
    await save('a');
    await rm(path.join(dir, '01_a.jpg'));
    await remove(makeRef('a'));
    expect(await readdir(dir)).toEqual([]);
    expect((await listBoards(root))[0]!.files).toEqual([]);
  });

  it('works on a broken index, which it rebuilds first', async () => {
    await save('a');
    await save('b');
    await writeFile(path.join(root, 'index.json'), 'broken');
    expect((await remove('01_a.jpg')).rebuilt).toContain('rebuilt from the Sidecars');
    expect((await readJson(path.join(root, 'index.json'))).boards.b.files).toEqual(['02_b.jpg']);
  });
});

describe('removeRef on a Library someone else made', () => {
  const sidecarOf = (file: string) => JSON.stringify({ ref: makeRef('x'), file, imageUrl: 'u' });

  it.each(['notes.txt', '.env', 'photo.jpg', '01_x.txt'])('refuses the listed file %s, which save never writes', async (file) => {
    await save('a');
    await writeFile(path.join(dir, file), 'mine');
    await writeFile(path.join(dir, `${file}.json`), sidecarOf(file));
    await listFiles('01_a.jpg', file);
    await expect(remove(file)).rejects.toThrow(/was not written by save/);
    expect(await readFile(path.join(dir, file), 'utf8')).toBe('mine');
  });

  it.each([
    ['no Sidecar', undefined],
    ['a Sidecar that is not one', '{}'],
    ['the Sidecar of another file', sidecarOf('09_other.jpg')],
  ])('refuses a listed image with %s', async (_what, sidecar) => {
    await save('a');
    await writeFile(path.join(dir, '02_x.jpg'), 'mine');
    if (sidecar) await writeFile(path.join(dir, '02_x.jpg.json'), sidecar);
    await listFiles('01_a.jpg', '02_x.jpg');
    await expect(remove('02_x.jpg')).rejects.toThrow(/was not written by save/);
    expect(await readFile(path.join(dir, '02_x.jpg'), 'utf8')).toBe('mine');
  });

  it('refuses entries that lead out of the Board or the Library', async () => {
    await save('a');
    await save('z', { board: 'other' });
    await writeFile(path.join(tmp, '01_x.jpg'), 'private');
    await writeFile(path.join(tmp, '01_x.jpg.json'), sidecarOf('01_x.jpg'));
    const listed = ['../../01_x.jpg', path.join(tmp, '01_x.jpg'), '../other/01_z.jpg'];
    await listFiles('01_a.jpg', ...listed);
    for (const target of [...listed, path.join(root, 'other', '01_z.jpg')]) await expect(remove(target)).rejects.toThrow(RefusedError);
    expect(await readFile(path.join(tmp, '01_x.jpg'), 'utf8')).toBe('private');
    expect(await keys('other')).toEqual(['z']);
  });

  it.each(['01_a.jpg', '01_a.jpg.json'])('refuses when %s is a symlink, inside the Library or out of it', async (name) => {
    await save('a');
    await save('z', { board: 'other' });
    for (const [n, target] of [path.join(root, 'other', '01_z.jpg'), path.join(tmp, 'outside')].entries()) {
      if (n === 1) await writeFile(target, sidecarOf('01_a.jpg'));
      await rm(path.join(dir, name));
      await symlink(target, path.join(dir, name));
      await expect(remove('01_a.jpg')).rejects.toThrow(RefusedError);
      expect((await readFile(target)).length).toBeGreaterThan(0);
      expect(await readdir(dir)).toEqual(['01_a.jpg', '01_a.jpg.json']);
    }
  });

  it('refuses a Board folder that is a symlink to another Board', async () => {
    await save('a');
    const file = path.join(root, 'index.json');
    const index = await readJson(file);
    index.boards.alias = { name: 'alias', files: ['01_a.jpg'] };
    await writeFile(file, JSON.stringify(index));
    await symlink(dir, path.join(root, 'alias'));
    await expect(remove('01_a.jpg', 'alias')).rejects.toThrow(RefusedError);
    expect(await keys()).toEqual(['a']);
  });

  it('refuses a folder with the name of an image, and what is in it', async () => {
    await save('a');
    await mkdir(path.join(dir, '02_x.jpg'));
    await writeFile(path.join(dir, '02_x.jpg', 'inside'), 'mine');
    await writeFile(path.join(dir, '02_x.jpg.json'), sidecarOf('02_x.jpg'));
    await listFiles('01_a.jpg', '02_x.jpg');
    await expect(remove('02_x.jpg')).rejects.toThrow(RefusedError);
    expect(await readFile(path.join(dir, '02_x.jpg', 'inside'), 'utf8')).toBe('mine');
  });

  it('removes the saved copy of a ref even when an older entry of it was swapped for a symlink', async () => {
    await save('a');
    await writeFile(path.join(tmp, 'outside'), 'private');
    await rm(path.join(dir, '01_a.jpg'));
    await symlink(path.join(tmp, 'outside'), path.join(dir, '01_a.jpg'));
    const second = await save('a');
    expect((await remove(makeRef('a'))).path).toBe(second.path);
    expect(await keys()).toEqual([]);
    expect(await readFile(path.join(tmp, 'outside'), 'utf8')).toBe('private');
  });

  // root ignores folder permissions, and Windows has none of this kind.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('changes nothing when the image cannot be deleted', async () => {
    await save('a');
    await chmod(dir, 0o555);
    try {
      await expect(remove('01_a.jpg')).rejects.toThrow(/EACCES/);
      expect(await keys()).toEqual(['a']);
    } finally {
      await chmod(dir, 0o755);
    }
  });
});

describe('notes and new Boards', () => {
  const sidecar = () => readJson(path.join(dir, '01_a.jpg.json'));

  it('says created only for the save that made the Board', async () => {
    expect((await save('a')).created).toBe(true);
    expect((await save('b')).created).toBeUndefined();
    expect((await save('a')).created).toBeUndefined();
    expect((await save('a', { board: 'other' })).created).toBe(true);
  });

  it('keeps the note in the Sidecar, and leaves it out when there is none', async () => {
    await save('a', { note: 'the green' });
    await save('b');
    expect((await sidecar()).note).toBe('the green');
    expect(await readJson(path.join(dir, '02_b.jpg.json'))).not.toHaveProperty('note');
  });

  it.each([
    ['noteRef', (note: string) => noteRef({ root, board: 'b', ref: makeRef('a'), note })],
    ['saveRef', (note: string) => save('a', { note })],
  ])('%s changes the note of a saved ref and nothing else', async (_name, write) => {
    const first = await save('a', { note: 'old' });
    const before = await sidecar();
    const index = await readFile(path.join(root, 'index.json'), 'utf8');
    const again = await write('new');
    expect(again).toEqual({ board: 'b', path: first.path, sidecarPath: first.sidecarPath, bytes: 3 });
    expect(await sidecar()).toEqual({ ...before, note: 'new' });
    expect(await readFile(path.join(root, 'index.json'), 'utf8')).toBe(index);
    expect(await readdir(dir)).toEqual(['01_a.jpg', '01_a.jpg.json']);
  });

  it('a save without a note keeps the one there is', async () => {
    await save('a', { note: 'old' });
    await save('a');
    expect((await sidecar()).note).toBe('old');
  });

  it('noteRef has nothing to say about a ref that is not saved, and makes no Board', async () => {
    await save('a');
    expect(await noteRef({ root, board: 'b', ref: makeRef('z'), note: 'n' })).toBeUndefined();
    expect(await noteRef({ root, board: 'nope', ref: makeRef('a'), note: 'n' })).toBeUndefined();
    expect((await readdir(root)).sort()).toEqual(['b', 'index.json']);
  });

  it('never writes a note through a symlink out of the Library', async () => {
    await save('a');
    const outside = path.join(tmp, 'outside.json');
    const text = await readFile(path.join(dir, '01_a.jpg.json'), 'utf8');
    await writeFile(outside, text);
    await rm(path.join(dir, '01_a.jpg.json'));
    await symlink(outside, path.join(dir, '01_a.jpg.json'));
    await noteRef({ root, board: 'b', ref: makeRef('a'), note: 'n' });
    expect(await readFile(outside, 'utf8')).toBe(text);
  });
});
