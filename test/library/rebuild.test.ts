import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listBoard, listBoards, openLibrary, readBoard, saveRef } from '../../src/library/store.js';

let tmp: string;
let root: string;
let index: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-rebuild-')));
  root = path.join(tmp, 'refs');
  index = path.join(root, 'index.json');
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const save = (board: string, key: string) =>
  saveRef({
    root,
    board,
    ref: { source: 'pinterest', key, imageUrl: `https://i.example/${key}.jpg` },
    image: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg', url: `https://i.example/${key}.jpg` },
  });
const keys = async (board: string) => (await listBoard(root, board)).map((s) => s.ref.key);
const boardsOnDisk = async () => JSON.parse(await readFile(index, 'utf8')).boards;
const CONFLICT = '<<<<<<< HEAD\n{ "version": 1 }\n=======\n';

describe.each([
  ['missing', () => rm(index)],
  ['cut by a merge conflict', () => writeFile(index, CONFLICT)],
  ['empty', () => writeFile(index, '')],
  ['JSON of another shape', () => writeFile(index, '{"boards":[]}')],
])('an index.json that is %s', (what, spoil) => {
  it('is read from the Sidecars, and reading writes nothing', async () => {
    await save('Warm Light', 'a');
    await save('Warm Light', 'b');
    await save('type', 'c');
    await spoil();
    const before = await readdir(root, { recursive: true });
    expect(await listBoards(root)).toEqual([
      { slug: 'type', name: 'type', files: ['01_c.jpg'] },
      { slug: 'warm-light', name: 'warm-light', files: ['01_a.jpg', '02_b.jpg'] },
    ]);
    expect(await keys('Warm Light')).toEqual(['a', 'b']);
    expect((await readBoard(root, 'type'))!.rebuilt).toMatch(/index\.json is (missing|broken)/);
    expect(await readdir(root, { recursive: true })).toEqual(before);
  });

  it('is written again by the next save, which says so and keeps a broken file', async () => {
    await save('Warm Light', 'a');
    await spoil();
    const text = await readFile(index, 'utf8').catch(() => undefined);
    const saved = await save('Warm Light', 'b');
    expect(path.basename(saved.path)).toBe('02_b.jpg');
    expect(saved.rebuilt).toContain('rebuilt from the Sidecars');
    expect((await boardsOnDisk())['warm-light']).toEqual({ name: 'Warm Light', files: ['01_a.jpg', '02_b.jpg'] });
    const kept = (await readdir(root)).filter((f) => f.startsWith('index.json.broken-'));
    expect(kept).toHaveLength(what === 'missing' ? 0 : 1);
    if (kept[0]) {
      expect(await readFile(path.join(root, kept[0]), 'utf8')).toBe(text);
      expect(saved.rebuilt).toContain(kept[0]);
    }
    expect((await save('Warm Light', 'c')).rebuilt).toBeUndefined();
    expect((await readBoard(root, 'Warm Light'))!.rebuilt).toBeUndefined();
  });
});

describe('what a rebuild lists', () => {
  it('orders by file number, past 99 too', async () => {
    await save('b', 'x');
    const dir = path.join(root, 'b');
    const sidecar = JSON.parse(await readFile(path.join(dir, '01_x.jpg.json'), 'utf8'));
    for (const file of ['100_a.jpg', '99_z.jpg', '02_c.jpg']) {
      await writeFile(path.join(dir, file), 'image');
      await writeFile(path.join(dir, `${file}.json`), JSON.stringify({ ...sidecar, file }));
    }
    await rm(index);
    expect((await listBoards(root))[0]!.files).toEqual(['01_x.jpg', '02_c.jpg', '99_z.jpg', '100_a.jpg']);
  });

  it('only images with a valid Sidecar, all of it inside the Library', async () => {
    await save('b', 'good');
    const dir = path.join(root, 'b');
    const good = JSON.parse(await readFile(path.join(dir, '01_good.jpg.json'), 'utf8'));
    const plant = async (file: string, sidecar: unknown, image = true) => {
      if (image) await writeFile(path.join(dir, file), 'image');
      await writeFile(path.join(dir, `${file}.json`), typeof sidecar === 'string' ? sidecar : JSON.stringify(sidecar));
    };
    await writeFile(path.join(dir, '02_none.jpg'), 'image');
    await plant('03_gone.jpg', { ...good, file: '03_gone.jpg' }, false);
    await plant('04_broken.jpg', '{');
    await plant('05_null.jpg', 'null');
    await plant('06_noref.jpg', { file: '06_noref.jpg' });
    await plant('07_other.jpg', { ...good, file: '01_good.jpg' });
    await plant('notes.txt', { ...good, file: 'notes.txt' });
    const outside = path.join(tmp, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, '01_x.jpg'), 'private');
    await writeFile(path.join(outside, '01_x.jpg.json'), JSON.stringify({ ...good, file: '01_x.jpg' }));
    await plant('08_link.jpg', { ...good, file: '08_link.jpg' }, false);
    await symlink(path.join(outside, '01_x.jpg'), path.join(dir, '08_link.jpg'));
    await writeFile(path.join(dir, '09_side.jpg'), 'image');
    await symlink(path.join(outside, '01_x.jpg.json'), path.join(dir, '09_side.jpg.json'));
    await symlink(outside, path.join(root, 'linked'));
    await mkdir(path.join(root, 'Not A Slug'));
    await mkdir(path.join(root, 'no-refs'));
    await rm(index);
    expect(await listBoards(root)).toEqual([{ slug: 'b', name: 'b', files: ['01_good.jpg'] }]);
  });

  it('a Library with nothing saved stays empty, with nothing to say about it', async () => {
    expect(await listBoards(root)).toEqual([]);
    expect((await save('b', 'a')).rebuilt).toBeUndefined();
  });

  it('a byte order mark does not make the index broken', async () => {
    await save('Warm Light', 'a');
    await writeFile(index, `\ufeff${await readFile(index, 'utf8')}`);
    expect((await listBoards(root))[0]!.name).toBe('Warm Light');
  });
});

describe('Board names after a rebuild', () => {
  it.each(['Ação', '日本 2026', 'C++', 'con', 'x'.repeat(100)])('%s still opens its folder and gets its name back', async (name) => {
    const first = await save(name, 'a');
    await rm(index);
    expect(await keys(name)).toEqual(['a']);
    const second = await save(name, 'b');
    expect(path.dirname(second.path)).toBe(path.dirname(first.path));
    expect(second.board).toBe(name);
    expect((await listBoards(root)).map((b) => b.name)).toEqual([name]);
  });

  it('two names that share a slug go back to their own folders', async () => {
    await save('Pôster', 'a');
    await save('Póster', 'b');
    await rm(index);
    expect([await keys('Póster'), await keys('Pôster')]).toEqual([['b'], ['a']]);
    await save('Póster', 'c');
    await save('Pôster', 'd');
    expect([await keys('Póster'), await keys('Pôster')]).toEqual([['b', 'c'], ['a', 'd']]);
  });

  it('typing the slug does not take the name away from the real one', async () => {
    await save('Ação', 'a');
    await rm(index);
    await save('acao', 'b');
    await save('Ação', 'c');
    expect(await keys('Ação')).toEqual(['a', 'b', 'c']);
  });
});

describe('a read while the first save of a Library runs', () => {
  // The image and its Sidecar are there, index.json is not yet, and the save holds the lock.
  const halfway = async () => {
    await save('Warm Light', 'a');
    const text = await readFile(index, 'utf8');
    await rm(index);
    await writeFile(path.join(root, 'index.lock'), '{}');
    return text;
  };

  it('waits for the index instead of calling it missing', async () => {
    const text = await halfway();
    const reading = openLibrary(root);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await writeFile(index, text);
    await rm(path.join(root, 'index.lock'));
    const library = await reading;
    expect([library.rebuilt, library.boards[0]!.name]).toEqual([undefined, 'Warm Light']);
  });

  it('does not wait long for a lock that was left behind', async () => {
    await halfway();
    const started = performance.now();
    const library = await openLibrary(root);
    expect(library.rebuilt).toContain('index.json is missing');
    expect(library.boards[0]!.files).toEqual(['01_a.jpg']);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
