import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, lstat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { FetchedImage, Ref } from '../../src/core/types.js';
import { renderMoodboard, writeMoodboard } from '../../src/library/moodboard.js';
import { saveRef, type Sidecar } from '../../src/library/store.js';

let tmp: string;
let root: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-moodboard-')));
  root = path.join(tmp, 'refs');
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function png(width: number, height: number, rgb: [number, number, number]): FetchedImage {
  const img = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    img.data[i * 4] = rgb[0];
    img.data[i * 4 + 1] = rgb[1];
    img.data[i * 4 + 2] = rgb[2];
    img.data[i * 4 + 3] = 255;
  }
  return { bytes: new Uint8Array(PNG.sync.write(img)), mimeType: 'image/png', url: 'https://i.example/o.png' };
}
const makeRef = (key: string, over: Partial<Ref> = {}): Ref => ({
  source: 'pinterest',
  key,
  imageUrl: `https://i.example/${key}.png`,
  ...over,
});
function sidecar(over: Partial<Omit<Sidecar, 'ref'>> & { ref?: Partial<Ref> } = {}): Sidecar {
  const { ref, ...rest } = over;
  return {
    ref: makeRef('k1', ref),
    file: '01_k1.png',
    mimeType: 'image/png',
    bytes: 10,
    savedAt: '2026-12-02T00:00:00.000Z',
    imageUrl: 'https://i.example/o.png',
    ...rest,
  };
}

describe('renderMoodboard', () => {
  it('escapes every sidecar string and links only http(s)', () => {
    const html = renderMoodboard({
      name: '<script>alert(1)</script>',
      palette: ['#aabbcc'],
      sidecars: [
        sidecar({
          file: 'a"><script>x</script>.png',
          ref: {
            title: '<script>alert(1)</script>',
            author: `Eve & "Mallory" <b>'`,
            sourceLink: 'javascript:alert(1)',
            pageUrl: 'JavaScript:alert(2)',
            sourceDomain: '<i>evil</i>',
            altText: '" onerror="alert(3)',
            palette: ['red;background:url(x)', '#112233'],
          },
        }),
      ],
    });
    expect(html).not.toContain('<script');
    expect(html.toLowerCase()).not.toContain('javascript:');
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<i>evil');
    expect(html).not.toContain('onerror="alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Eve &amp; &quot;Mallory&quot;');
    expect(html).toContain('&#39;');
    expect(html).not.toContain('background:url(x)');
    expect(html).toContain('#112233');
  });

  it('prints a note under its image, escaped, and nothing where there is none', () => {
    const page = (note?: unknown) => renderMoodboard({ name: 'b', palette: [], sidecars: [sidecar({ note } as object)] });
    const html = page(' the <b>green</b> & "type"\nsecond line ');
    expect(html).toContain('<span class="note">the &lt;b&gt;green&lt;/b&gt; &amp; &quot;type&quot;\nsecond line</span>');
    expect(html.indexOf('class="note"')).toBeGreaterThan(html.indexOf('<img '));
    for (const none of [undefined, '', '  ', 7, { toString: 1 }]) expect(page(none)).not.toContain('class="note"');
  });

  it('links http and https sources', () => {
    const html = renderMoodboard({
      name: 'b',
      palette: [],
      sidecars: [sidecar({ ref: { sourceLink: 'https://example.com/a?x=1&y=2', pageUrl: 'http://pin.example/p/1' } })],
    });
    expect(html).toContain('href="https://example.com/a?x=1&amp;y=2"');
    expect(html).toContain('href="http://pin.example/p/1"');
  });

  it('has no script, one vermilion rule, the paper and ink colours and the responsive columns', () => {
    const html = renderMoodboard({ name: 'Warm Light', palette: ['#c47b6c'], sidecars: [sidecar()] });
    expect(html).not.toMatch(/<script/i);
    expect(html.match(/#B4432E/gi)).toHaveLength(1);
    expect(html).toContain('#EFE3C8');
    expect(html).toContain('#3A2A1C');
    expect(html).toContain('Cinzel');
    expect(html).toContain('EB+Garamond');
    expect(html).toContain('column-count: 4');
    expect(html).toContain('max-width: 700px');
    expect(html).toContain('max-width: 400px');
    expect(html).toContain('loading="lazy"');
  });
});

describe('writeMoodboard', () => {
  async function saveTwo(board = 'Warm Light') {
    await saveRef({
      root,
      board,
      ref: makeRef('aaa', { author: 'Ana', title: 'First' }),
      image: png(40, 60, [200, 60, 40]),
      extra: { palette: ['#c8503c', '#d2a653'] },
    });
    await saveRef({
      root,
      board,
      ref: makeRef('bbb', { author: 'Bo', sourceLink: 'https://example.com/b' }),
      image: png(60, 40, [60, 90, 200]),
      extra: { palette: ['#3c5ac8'] },
    });
  }

  it('writes moodboard.html with both files and the merged palette', async () => {
    await saveTwo();
    const out = await writeMoodboard(root, 'Warm Light');
    expect(out.path).toBe(path.join(root, 'warm-light', 'moodboard.html'));
    expect(out.refs).toBe(2);
    expect(out.palette.length).toBeGreaterThan(0);
    const html = await readFile(out.path, 'utf8');
    expect(html).toContain('01_aaa.png');
    expect(html).toContain('02_bbb.png');
    for (const hex of out.palette) expect(html).toContain(hex);
    expect(html.match(/#B4432E/gi)).toHaveLength(1);
    expect(html).toContain('#EFE3C8');
    expect(html).toContain('<h1>Warm Light</h1>');
  });

  it('refuses an empty board', async () => {
    await expect(writeMoodboard(root, 'nothing')).rejects.toThrow(RefusedError);
    await expect(writeMoodboard(root, 'nothing')).rejects.toThrow('Board "nothing" has no saved refs');
  });

  it('slugs a hostile board name inside the root', async () => {
    await saveTwo('../x');
    const out = await writeMoodboard(root, '../x');
    expect(path.dirname(out.path)).toBe(path.join(root, 'x'));
  });

  it('refuses a board folder that is a symlink to a directory outside the root', async () => {
    await saveTwo('Warm Light');
    const outside = path.join(tmp, 'outside');
    await mkdir(outside);
    await rm(path.join(root, 'warm-light'), { recursive: true });
    await symlink(outside, path.join(root, 'warm-light'));
    await expect(writeMoodboard(root, 'Warm Light')).rejects.toThrow(RefusedError);
    expect(await readdir(outside)).toEqual([]);
  });

  it('replaces a planted symlink at moodboard.html without touching its target', async () => {
    await saveTwo();
    const victim = path.join(tmp, 'victim.txt');
    await writeFile(victim, 'precious');
    const target = path.join(root, 'warm-light', 'moodboard.html');
    await symlink(victim, target);
    const out = await writeMoodboard(root, 'Warm Light');
    expect(await readFile(victim, 'utf8')).toBe('precious');
    expect((await lstat(out.path)).isFile()).toBe(true);
    expect((await lstat(out.path)).isSymbolicLink()).toBe(false);
    expect(await readFile(out.path, 'utf8')).toContain('<html');
  });

  it('regenerating changes only moodboard.html', async () => {
    await saveTwo();
    const dir = path.join(root, 'warm-light');
    await writeMoodboard(root, 'Warm Light');
    const snapshot = async () => {
      const entries: Record<string, string> = {};
      for (const f of [...(await readdir(dir)), '../index.json']) {
        if (f === 'moodboard.html') continue;
        entries[f] = (await readFile(path.join(dir, f))).toString('base64');
      }
      return entries;
    };
    const before = await snapshot();
    await writeMoodboard(root, 'Warm Light');
    expect(await snapshot()).toEqual(before);
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
});

describe.runIf(process.env.MOODBOARD_SAMPLE_DIR)('sample moodboard', () => {
  it('renders eight synthetic images of mixed ratios', async () => {
    const dir = path.resolve(process.env.MOODBOARD_SAMPLE_DIR as string);
    const sampleRoot = path.join(dir, 'refs');
    await rm(sampleRoot, { recursive: true, force: true });
    const shapes: Array<[number, number, [number, number, number], string[]]> = [
      [600, 800, [196, 123, 108], ['#c47b6c', '#efe3c8', '#3a2a1c']],
      [800, 600, [210, 166, 83], ['#d2a653', '#8e9f78']],
      [600, 600, [142, 159, 120], ['#8e9f78', '#62809b']],
      [500, 900, [98, 128, 155], ['#62809b', '#3a2a1c']],
      [900, 500, [58, 42, 28], ['#3a2a1c', '#c49a2c']],
      [700, 800, [196, 154, 44], ['#c49a2c', '#efe3c8']],
      [640, 480, [180, 67, 46], ['#b4432e', '#c47b6c']],
      [480, 700, [225, 210, 180], ['#e1d2b4', '#d2a653', '#8e9f78']],
    ];
    const titles = [
      'Loggia at dusk',
      'Pigment study in ochre',
      'Salvia leaf, plate eleven',
      'Tall window, north light',
      'Ink wash, sepia ground',
      'Gold leaf on gesso',
      'Cinnabar and rose madder',
      'A very long caption that wraps over several lines to see how the plate holds its text',
    ];
    for (const [i, [w, h, rgb, palette]] of shapes.entries()) {
      await saveRef({
        root: sampleRoot,
        board: 'sample',
        ref: makeRef(`sample${i + 1}`, {
          title: titles[i],
          author: ['Ana Reis', 'Bo Lindqvist', 'Caio Mendes', 'Dara Okafor'][i % 4],
          sourceDomain: ['example.com', 'atelier.example', 'folio.example'][i % 3],
          sourceLink: `https://${['example.com', 'atelier.example', 'folio.example'][i % 3]}/work/${i + 1}`,
          pageUrl: `https://pin.example/pin/${i + 1}`,
          width: w,
          height: h,
        }),
        image: png(w, h, rgb),
        extra: { palette },
      });
    }
    const out = await writeMoodboard(sampleRoot, 'sample');
    expect(out.refs).toBe(8);
    expect((await stat(out.path)).isFile()).toBe(true);
    console.error(`MOODBOARD ${out.path}`);
  });
});
