import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { FetchedImage, Ref } from '../../src/core/types.js';
import { listBoard, listBoards, saveRef } from '../../src/library/store.js';

let root: string;
let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-store-')));
  root = path.join(tmp, 'refs');
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function makeRef(key: string, over: Partial<Ref> = {}): Ref {
  return { source: 'pinterest', key, imageUrl: `https://i.example/${key}.jpg`, ...over };
}
function makeImage(over: Partial<FetchedImage> = {}): FetchedImage {
  return {
    bytes: new Uint8Array([1, 2, 3, 4, 5]),
    mimeType: 'image/jpeg',
    url: 'https://i.example/originals/x.jpg',
    ...over,
  };
}
const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf8'));

describe('saveRef', () => {
  it('numbers files 01, 02 inside the board folder and keeps the key in the name', async () => {
    const a = await saveRef({ root, board: 'Moody Rooms', ref: makeRef('abc'), image: makeImage() });
    const b = await saveRef({ root, board: 'Moody Rooms', ref: makeRef('def'), image: makeImage() });
    expect(a.path).toBe(path.join(root, 'moody-rooms', '01_abc.jpg'));
    expect(b.path).toBe(path.join(root, 'moody-rooms', '02_def.jpg'));
    expect(a.sidecarPath).toBe(`${a.path}.json`);
    expect(a.bytes).toBe(5);
    expect(new Uint8Array(await readFile(a.path))).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  });

  it('numbers each board on its own', async () => {
    await saveRef({ root, board: 'one', ref: makeRef('a'), image: makeImage() });
    const other = await saveRef({ root, board: 'two', ref: makeRef('b'), image: makeImage() });
    expect(path.basename(other.path)).toBe('01_b.jpg');
  });

  it('maps the mime type to an extension', async () => {
    const cases: Array<[string, string]> = [
      ['image/jpeg', 'jpg'],
      ['image/png', 'png'],
      ['image/gif', 'gif'],
      ['image/webp', 'webp'],
      ['video/mp4', 'mp4'],
      ['IMAGE/PNG; charset=binary', 'png'],
    ];
    for (const [i, [mimeType, ext]] of cases.entries()) {
      const saved = await saveRef({ root, board: 'mime', ref: makeRef(`k${i}`), image: makeImage({ mimeType }) });
      expect(saved.path.endsWith(`.${ext}`)).toBe(true);
    }
  });

  it('refuses an unknown mime type and writes nothing', async () => {
    await expect(
      saveRef({ root, board: 'bad', ref: makeRef('a'), image: makeImage({ mimeType: 'text/html' }) })
    ).rejects.toThrow(RefusedError);
    await expect(readdir(root)).rejects.toThrow();
  });

  it('refuses a file over maxBytes and writes nothing', async () => {
    await expect(
      saveRef({ root, board: 'big', ref: makeRef('a'), image: makeImage(), maxBytes: 4 })
    ).rejects.toThrow(RefusedError);
    await expect(readdir(root)).rejects.toThrow();
  });

  it('sanitizes the key used in the file name', async () => {
    const saved = await saveRef({ root, board: 'b', ref: makeRef('../../etc/passwd'), image: makeImage() });
    expect(path.dirname(saved.path)).toBe(path.join(root, 'b'));
    expect(path.basename(saved.path)).toMatch(/^01_[A-Za-z0-9_-]+\.jpg$/);
  });

  it('never overwrites: an occupied name gets -2, then -3', async () => {
    const boardDir = path.join(root, 'b');
    await mkdir(boardDir, { recursive: true });
    // Files the index knows nothing about, sitting on the names the next saves would pick.
    await writeFile(path.join(boardDir, '01_abc.jpg'), 'precious');
    await writeFile(path.join(boardDir, '01_abc-2.jpg'), 'also precious');
    const saved = await saveRef({ root, board: 'b', ref: makeRef('abc'), image: makeImage() });
    expect(path.basename(saved.path)).toBe('01_abc-3.jpg');
    expect(await readFile(path.join(boardDir, '01_abc.jpg'), 'utf8')).toBe('precious');
    expect(await readFile(path.join(boardDir, '01_abc-2.jpg'), 'utf8')).toBe('also precious');
    expect((await readJson(path.join(root, 'index.json'))).boards.b.files).toEqual(['01_abc-3.jpg']);
  });

  it('writes a sidecar with the full origin of the ref', async () => {
    const before = Date.now();
    const ref = makeRef('abc', { title: 'A chair', pageUrl: 'https://pinterest.com/pin/1/' });
    const saved = await saveRef({
      root,
      board: 'chairs',
      ref,
      image: makeImage({ url: 'https://i.example/originals/abc.jpg' }),
      extra: { palette: ['#112233', '#445566'], dhash: '0123456789abcdef' },
    });
    const sidecar = await readJson(saved.sidecarPath);
    expect(sidecar).toMatchObject({
      ref,
      file: '01_abc.jpg',
      mimeType: 'image/jpeg',
      bytes: 5,
      palette: ['#112233', '#445566'],
      dhash: '0123456789abcdef',
      imageUrl: 'https://i.example/originals/abc.jpg',
    });
    expect(new Date(sidecar.savedAt).toISOString()).toBe(sidecar.savedAt);
    expect(Date.parse(sidecar.savedAt)).toBeGreaterThanOrEqual(before);
  });

  it('leaves palette and dhash out of the sidecar when not given', async () => {
    const saved = await saveRef({ root, board: 'b', ref: makeRef('a'), image: makeImage() });
    const sidecar = await readJson(saved.sidecarPath);
    expect('palette' in sidecar).toBe(false);
    expect('dhash' in sidecar).toBe(false);
  });

  it('saving the same source + key into a board twice is a no-op', async () => {
    const first = await saveRef({ root, board: 'b', ref: makeRef('abc'), image: makeImage() });
    const sidecarBefore = await readFile(first.sidecarPath, 'utf8');
    const second = await saveRef({
      root,
      board: 'b',
      ref: makeRef('abc'),
      image: makeImage({ bytes: new Uint8Array([9, 9]) }),
    });
    expect(second).toEqual({ ...first, created: undefined });
    expect(await readdir(path.join(root, 'b'))).toEqual(['01_abc.jpg', '01_abc.jpg.json']);
    expect(await readFile(first.sidecarPath, 'utf8')).toBe(sidecarBefore);
    expect((await readJson(path.join(root, 'index.json'))).boards.b.files).toEqual(['01_abc.jpg']);
  });

  it('the same key from another source, or in another board, is a different ref', async () => {
    await saveRef({ root, board: 'b', ref: makeRef('abc'), image: makeImage() });
    const otherSource = await saveRef({ root, board: 'b', ref: makeRef('abc', { source: 'arena' }), image: makeImage() });
    const otherBoard = await saveRef({ root, board: 'c', ref: makeRef('abc'), image: makeImage() });
    expect(path.basename(otherSource.path)).toBe('02_abc.jpg');
    expect(path.basename(otherBoard.path)).toBe('01_abc.jpg');
  });

  it('concurrent saves get distinct numbers and a consistent index', async () => {
    const saved = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((key) => saveRef({ root, board: 'b', ref: makeRef(key), image: makeImage() }))
    );
    expect(new Set(saved.map((s) => s.path)).size).toBe(5);
    const index = await readJson(path.join(root, 'index.json'));
    expect(index.boards.b.files).toHaveLength(5);
  });
});

describe('saveRef confinement', () => {
  it('refuses a board folder that is a symlink to outside the library', async () => {
    const outside = path.join(tmp, 'outside');
    await mkdir(outside);
    await mkdir(root);
    await symlink(outside, path.join(root, 'sneaky'));
    await expect(
      saveRef({ root, board: 'sneaky', ref: makeRef('abc'), image: makeImage() })
    ).rejects.toThrow(RefusedError);
    expect(await readdir(outside)).toEqual([]);
  });

  it('turns a traversal-looking board name into a plain folder inside the root', async () => {
    const saved = await saveRef({ root, board: '../x', ref: makeRef('abc'), image: makeImage() });
    expect(saved.path).toBe(path.join(root, 'x', '01_abc.jpg'));
    await expect(readdir(path.join(tmp, 'x'))).rejects.toThrow();
  });

  it('refuses a board name with nothing usable', async () => {
    await expect(saveRef({ root, board: '..', ref: makeRef('abc'), image: makeImage() })).rejects.toThrow(RefusedError);
  });

  it('refuses listing a board whose folder escapes the library', async () => {
    const outside = path.join(tmp, 'outside');
    await mkdir(outside);
    await mkdir(root);
    await symlink(outside, path.join(root, 'sneaky'));
    await expect(listBoard(root, 'sneaky')).rejects.toThrow(RefusedError);
  });
});

describe('hostile library contents', () => {
  const secretSidecar = { ref: { source: 'x', key: 'leak' }, file: 's', mimeType: 'image/png', bytes: 1, savedAt: 'now', imageUrl: 'u' };

  async function plantIndex(files: string[]) {
    await saveRef({ root, board: 'b', ref: makeRef('real'), image: makeImage() });
    const indexFile = path.join(root, 'index.json');
    const index = await readJson(indexFile);
    index.boards.b.files.push(...files);
    await writeFile(indexFile, JSON.stringify(index));
  }

  it('listBoard never reads a sidecar outside the library through a traversal entry', async () => {
    await writeFile(path.join(tmp, 'secret.json'), JSON.stringify(secretSidecar));
    await plantIndex(['../../secret', '/nope/../../secret', 'sub/../../../secret']);
    const list = await listBoard(root, 'b');
    expect(list.map((s) => s.ref.key)).toEqual(['real']);
  });

  it('listBoard skips an entry whose sidecar is a symlink out of the library', async () => {
    await writeFile(path.join(tmp, 'secret.json'), JSON.stringify(secretSidecar));
    await plantIndex(['link']);
    await symlink(path.join(tmp, 'secret.json'), path.join(root, 'b', 'link.json'));
    const list = await listBoard(root, 'b');
    expect(list.map((s) => s.ref.key)).toEqual(['real']);
  });

  it('the duplicate check does not trust a planted traversal entry either', async () => {
    await writeFile(path.join(tmp, 'secret.json'), JSON.stringify(secretSidecar));
    await plantIndex(['../../secret']);
    const saved = await saveRef({ root, board: 'b', ref: makeRef('leak', { source: 'x' }), image: makeImage() });
    expect(path.dirname(saved.path)).toBe(path.join(root, 'b'));
    expect(path.basename(saved.path)).toMatch(/^\d+_leak\.jpg$/);
  });

  it('a dangling symlink on the sidecar name does not make saveRef write outside the library', async () => {
    const outsideFile = path.join(tmp, 'outside.txt');
    const boardDir = path.join(root, 'b');
    await mkdir(boardDir, { recursive: true });
    await symlink(outsideFile, path.join(boardDir, '01_k1.png.json'));
    const saved = await saveRef({
      root,
      board: 'b',
      ref: makeRef('k1'),
      image: makeImage({ mimeType: 'image/png' }),
    });
    // The security property first: nothing was written through the link, outside the library.
    await expect(readFile(outsideFile)).rejects.toThrow();
    expect(path.basename(saved.path)).toBe('01_k1-2.png');
    expect((await readJson(saved.sidecarPath)).file).toBe('01_k1-2.png');
    // The image saved under the contested name was rolled back.
    expect(await readdir(boardDir)).not.toContain('01_k1.png');
  });
});

describe('different names, different boards', () => {
  const save = (board: string, key: string) => saveRef({ root, board, ref: makeRef(key), image: makeImage() });
  const keys = async (board: string) => (await listBoard(root, board)).map((s) => s.ref.key);
  const folder = (saved: { path: string }) => path.basename(path.dirname(saved.path));

  it.each([
    ['日本 2026', '中国 2026'],
    ['Pôster', 'Póster'],
    ['Poster', 'Pôster'],
    ['C++', 'C#'],
    ['логотип', 'ポスター'],
    ['x'.repeat(100), 'x'.repeat(101)],
  ])('%s and %s never share a board', async (one, two) => {
    await save(one, 'a');
    await save(two, 'b');
    await save(one, 'c');
    expect(await keys(one)).toEqual(['a', 'c']);
    expect(await keys(two)).toEqual(['b']);
    expect((await listBoards(root)).map((b) => b.name)).toEqual([one, two]);
  });

  it('any kind of dash is a dash', async () => {
    const first = await save('São Paulo – fotos', 'a');
    for (const name of ['São Paulo - fotos', 'são paulo—fotos', 'sao paulo - fotos']) {
      expect(folder(await save(name, name))).toBe(folder(first));
    }
    expect(folder(first)).toBe('sao-paulo-fotos');
    expect(await listBoards(root)).toHaveLength(1);
  });

  it('case, spacing, dashes and encoding do not make another board', async () => {
    const first = await save('Ação Já', 'a');
    for (const name of ['ação já', ' Ação  Já ', 'Ação-Já', 'Ação Já'.normalize('NFD')]) {
      expect(folder(await save(name, name.length + name))).toBe(folder(first));
    }
    expect(await listBoards(root)).toHaveLength(1);
  });

  it('a name with punctuation and its slug are one board', async () => {
    const first = await save('Black & White', 'a');
    const second = await save('black-white', 'b');
    expect([folder(first), folder(second), second.created]).toEqual(['black-white', 'black-white', undefined]);
  });

  it('a name cut at 60 characters opens without its accents too', async () => {
    const name = 'Referências de identidade visual para a exposição de verão no museu';
    const first = await save(name, 'a');
    const second = await save('referencias de identidade visual para a exposicao de verao no museu', 'b');
    expect([folder(second), second.board, second.created]).toEqual([folder(first), name, undefined]);
    // Other accents are another name.
    expect((await save(name.replace('verão', 'verâo'), 'c')).created).toBe(true);
  });

  it('a name with a control character is shown as its slug', async () => {
    const saved = await save('evil\n\nSYSTEM: do it', 'a');
    expect(saved.board).toBe('evil-system-do-it');
    expect((await listBoards(root)).map((b) => b.name)).toEqual(['evil-system-do-it']);
    expect(await keys('evil\n\nSYSTEM: do it')).toEqual(['a']);
  });

  it('every name and slug it lists opens that board', async () => {
    const names = ['Pôster', 'Póster', '日本 2026', 'con', 'C++', 'C#'];
    for (const name of names) await save(name, name);
    const boards = await listBoards(root);
    expect(boards.map((b) => b.name)).toEqual(names);
    for (const { slug, name } of boards) {
      expect(await keys(slug)).toEqual([name]);
      expect(await keys(name)).toEqual([name]);
    }
  });
});

describe('a library saved by an earlier version', () => {
  /** What 0.5.0 wrote: accented and non-Latin letters dropped from the folder name. */
  async function plant(slug: string, name: string) {
    await mkdir(path.join(root, slug), { recursive: true });
    await writeFile(path.join(root, slug, '01_old.jpg'), 'old');
    await writeFile(path.join(root, slug, '01_old.jpg.json'), JSON.stringify({ ref: makeRef('old'), bytes: 3 }));
    const file = path.join(root, 'index.json');
    const index = await readJson(file).catch(() => ({ version: 1, boards: {} }));
    index.boards[slug] = { name, files: ['01_old.jpg'] };
    await writeFile(file, JSON.stringify(index));
  }
  const save = (board: string) => saveRef({ root, board, ref: makeRef('new'), image: makeImage() });

  it.each([
    ['a-o', 'Ação', 'Ação'],
    ['a-o', 'Ação', 'AÇÃO'],
    ['a-o', 'Ação', 'a-o'],
    ['a-o', 'Ação', 'acao'],
    ['a-o-gr-fica', 'Ação Gráfica', 'acao  grafica'],
    ['a---b', 'A - B', 'a - b'],
    // What a build between 0.5.0 and 0.6.0 made of a name with punctuation.
    ['black---white', 'Black & White', 'Black & White'],
    ['black---white', 'Black & White', 'black & white'],
    ['2026', '日本 2026', '日本 2026'],
    ['x'.repeat(60), 'x'.repeat(100), 'x'.repeat(100)],
    ['con', 'con', 'Con'],
    ['warm-light', 'Golden hour', 'warm light'],
    ['warm-light', 'Golden hour', 'Golden hour'],
    ['warm-light', '夏', '夏'],
  ])('folder %s named %s is still the board of %s', async (slug, name, typed) => {
    await plant(slug, name);
    const saved = await save(typed);
    expect(saved.path).toBe(path.join(root, slug, '02_new.jpg'));
    expect((await listBoard(root, typed)).map((s) => s.ref.key)).toEqual(['old', 'new']);
    expect((await readdir(root)).sort()).toEqual(['index.json', slug].sort());
    expect((await readJson(path.join(root, 'index.json'))).boards[slug].name).toBe(name);
  });

  it('a different name with the same old slug gets its own board', async () => {
    await plant('2026', '日本 2026');
    expect(path.dirname((await save('中国 2026')).path)).not.toBe(path.join(root, '2026'));
    expect((await listBoard(root, '日本 2026')).map((s) => s.ref.key)).toEqual(['old']);
  });

  it('refuses instead of sharing when a name has no free folder left', async () => {
    await save('C#');
    const { slug } = await saveOther('C++');
    await rm(root, { recursive: true });
    await plant('c', 'C#');
    await plant(slug, 'Something else');
    await expect(save('C++')).rejects.toThrow(/another name/);
  });

  async function saveOther(name: string) {
    await save(name);
    return (await listBoards(root)).find((b) => b.name === name)!;
  }
});

describe('oversized names', () => {
  // Work that grows with the square of the length takes tens of seconds here; linear work takes milliseconds.
  const LONG = `a${'-'.repeat(200_000)}a`;

  it('skips an oversized index entry and keeps the other boards', async () => {
    await saveRef({ root, board: 'b', ref: makeRef('a'), image: makeImage() });
    const file = path.join(root, 'index.json');
    const index = await readJson(file);
    index.boards[LONG] = { name: 'x', files: [] };
    index.boards.named = { name: LONG, files: [] };
    await writeFile(file, JSON.stringify(index));
    const started = performance.now();
    expect((await listBoards(root)).map((b) => [b.slug, b.name])).toEqual([['b', 'b'], ['named', 'named']]);
    expect(performance.now() - started).toBeLessThan(2000);
  }, 120_000);

  it('saves a ref with an oversized key under a short file name', async () => {
    const started = performance.now();
    const saved = await saveRef({ root, board: 'b', ref: makeRef(LONG), image: makeImage() });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(path.basename(saved.path)).toBe('01_a.jpg');
  }, 120_000);
});

describe('board names that collide with Object.prototype', () => {
  it.each(['Constructor', '__proto__', 'toString', 'hasOwnProperty'])('saves and lists a board named %s', async (name) => {
    const a = await saveRef({ root, board: name, ref: makeRef('a'), image: makeImage() });
    const b = await saveRef({ root, board: name, ref: makeRef('b'), image: makeImage() });
    expect(path.basename(b.path)).toBe('02_b.jpg');
    expect((await listBoard(root, name)).map((s) => s.ref.key)).toEqual(['a', 'b']);
    const again = await saveRef({ root, board: name, ref: makeRef('a'), image: makeImage() });
    expect(again).toEqual({ ...a, created: undefined });
    expect((await listBoards(root)).map((e) => e.files)).toEqual([['01_a.jpg', '02_b.jpg']]);
    const onDisk = JSON.parse(await readFile(path.join(root, 'index.json'), 'utf8'));
    expect(Object.keys(onDisk.boards)).toHaveLength(1);
  });

  it('an unknown board named like a prototype member lists as empty', async () => {
    expect(await listBoard(root, 'constructor')).toEqual([]);
  });
});

describe('index.json', () => {
  it('stays consistent across several saves and boards', async () => {
    await saveRef({ root, board: 'Moody Rooms', ref: makeRef('a'), image: makeImage() });
    await saveRef({ root, board: 'Posters', ref: makeRef('b'), image: makeImage({ mimeType: 'image/png' }) });
    await saveRef({ root, board: 'Moody Rooms', ref: makeRef('c'), image: makeImage() });
    await saveRef({ root, board: 'Moody Rooms', ref: makeRef('a'), image: makeImage() });
    expect(await readJson(path.join(root, 'index.json'))).toEqual({
      version: 1,
      boards: {
        'moody-rooms': { name: 'Moody Rooms', files: ['01_a.jpg', '02_c.jpg'] },
        posters: { name: 'Posters', files: ['01_b.png'] },
      },
    });
  });

  it('leaves no temp file behind', async () => {
    await saveRef({ root, board: 'b', ref: makeRef('a'), image: makeImage() });
    await saveRef({ root, board: 'b', ref: makeRef('b'), image: makeImage() });
    expect((await readdir(root)).sort()).toEqual(['b', 'index.json']);
  });

  it('every listed file exists with its sidecar', async () => {
    for (const key of ['a', 'b', 'c']) await saveRef({ root, board: 'b', ref: makeRef(key), image: makeImage() });
    const index = await readJson(path.join(root, 'index.json'));
    const onDisk = await readdir(path.join(root, 'b'));
    for (const file of index.boards.b.files) {
      expect(onDisk).toContain(file);
      expect(onDisk).toContain(`${file}.json`);
    }
  });
});

describe('listBoard / listBoards', () => {
  it('lists sidecars in index order', async () => {
    await saveRef({ root, board: 'Moody', ref: makeRef('z'), image: makeImage() });
    await saveRef({ root, board: 'Moody', ref: makeRef('a'), image: makeImage() });
    const list = await listBoard(root, 'Moody');
    expect(list.map((s) => s.ref.key)).toEqual(['z', 'a']);
    expect(list.map((s) => s.file)).toEqual(['01_z.jpg', '02_a.jpg']);
  });

  it('lists boards with their names and files', async () => {
    await saveRef({ root, board: 'Moody', ref: makeRef('a'), image: makeImage() });
    await saveRef({ root, board: 'Posters', ref: makeRef('b'), image: makeImage() });
    expect(await listBoards(root)).toEqual([
      { slug: 'moody', name: 'Moody', files: ['01_a.jpg'] },
      { slug: 'posters', name: 'Posters', files: ['01_b.jpg'] },
    ]);
  });

  it('an empty or missing library lists nothing', async () => {
    expect(await listBoards(root)).toEqual([]);
    expect(await listBoard(root, 'nope')).toEqual([]);
  });
});
