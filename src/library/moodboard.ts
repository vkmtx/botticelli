import { randomBytes } from 'node:crypto';
import { lstat, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RefusedError } from '../core/errors.js';
import { mergePalettes } from '../pipeline/index.js';
import { assertInside } from './paths.js';
import { readBoard, type Sidecar } from './store.js';

export interface MoodboardInput {
  name: string;
  sidecars: Sidecar[];
  palette: string[];
}

const FILE_NAME = 'moodboard.html';
const HEX = /^#[0-9a-fA-F]{6}$/;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Every string that came from a Sidecar goes through here before it touches the page. */
const esc = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c] as string);

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** An http(s) URL, normalised by the URL parser; anything else (javascript:, data:, …) is not a link. */
function webUrl(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const hexes = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((h): h is string => typeof h === 'string' && HEX.test(h)) : [];

function link(url: string | undefined, label: string): string {
  return url ? `<a href="${esc(url)}" rel="noopener noreferrer">${esc(label)}</a>` : esc(label);
}

function domainOf(ref: Sidecar['ref']): string {
  const declared = text(ref.sourceDomain);
  if (declared) return declared;
  const url = webUrl(ref.sourceLink);
  if (url) return new URL(url).hostname.replace(/^www\./, '');
  return text(ref.source) ?? 'source';
}

const pad = (n: number): string => String(n).padStart(2, '0');

function swatches(colours: string[], className: string): string {
  return colours
    .map((hex) => `<span class="${className}" style="background:${esc(hex)}" title="${esc(hex)}"></span>`)
    .join('');
}

function figure(sidecar: Sidecar, index: number): string {
  const ref = (sidecar.ref ?? {}) as Sidecar['ref'];
  const n = pad(index + 1);
  const title = text(ref.title);
  const author = text(ref.author);
  const alt = text(ref.altText) ?? title ?? text(ref.description) ?? `Reference ${n}`;
  const dims =
    Number.isInteger(ref.width) && Number.isInteger(ref.height) && (ref.width as number) > 0 && (ref.height as number) > 0
      ? ` width="${ref.width}" height="${ref.height}"`
      : '';
  const domain = link(webUrl(ref.sourceLink) ?? webUrl(ref.pageUrl), domainOf(ref));
  const colours = hexes(sidecar.palette ?? ref.palette);
  const note = text(sidecar.note);
  return `<figure id="tab-${n}">
  <div class="mount"><img src="${esc(encodeURIComponent(String(sidecar.file)))}"${dims} loading="lazy" alt="${esc(alt)}"></div>
  <figcaption>
    <span class="num">Tab. ${n}</span>
    ${title ? `<span class="title">${esc(title)}</span>` : ''}
    <span class="by">${author ? `${esc(author)} &middot; ` : ''}${domain}</span>
    ${note ? `<span class="note">${esc(note)}</span>` : ''}
    ${colours.length ? `<span class="chips">${swatches(colours, 'chip')}</span>` : ''}
  </figcaption>
</figure>`;
}

function credit(sidecar: Sidecar, index: number): string {
  const ref = (sidecar.ref ?? {}) as Sidecar['ref'];
  const parts = [text(ref.author) ?? 'Unknown author'].map(esc);
  const source = webUrl(ref.sourceLink);
  const page = webUrl(ref.pageUrl);
  const plain = (value: unknown): string | undefined => {
    const t = text(value);
    return t && !/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : undefined; // a foreign scheme is never echoed
  };
  const sourceText = plain(ref.sourceLink);
  const pageText = plain(ref.pageUrl);
  if (source) parts.push(`source ${link(source, source)}`);
  else if (sourceText) parts.push(`source ${esc(sourceText)}`);
  if (page) parts.push(`page ${link(page, page)}`);
  else if (pageText) parts.push(`page ${esc(pageText)}`);
  return `<li value="${index + 1}">${parts.join(' &middot; ')}</li>`;
}

// Paper grain: fractal noise, baked at low alpha so it reads as tooth in the paper, not as a pattern.
const GRAIN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240">' +
  '<filter id="n" x="0" y="0" width="100%" height="100%">' +
  '<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch"/>' +
  '<feColorMatrix values="0 0 0 0 0.227  0 0 0 0 0.165  0 0 0 0 0.11  0 0 0 0.9 0"/>' +
  '</filter><rect width="100%" height="100%" filter="url(#n)"/></svg>';
const GRAIN = `url("data:image/svg+xml,${encodeURIComponent(GRAIN_SVG)}")`;

const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600&family=EB+Garamond:ital,wght@0,400;0,500;1,400&display=swap';

const CSS = `
:root {
  --charta: #EFE3C8;
  --sepia: #3A2A1C;
  --sepia-soft: rgba(58, 42, 28, 0.62);
  --caeruleum: #62809B;
  --display: 'Cinzel', 'Trajan Pro', Georgia, serif;
  --body: 'EB Garamond', Georgia, serif;
  --gap: 2.25rem;
  --margin: clamp(2rem, 7vw, 6.5rem);
}
* { box-sizing: border-box; }
html { background: var(--charta); }
body {
  margin: 0;
  color: var(--sepia);
  background: var(--charta);
  font-family: var(--body);
  font-size: 1.125rem;
  line-height: 1.5;
  position: relative;
  min-height: 100vh;
  -webkit-font-smoothing: antialiased;
}
body::before {
  content: '';
  position: fixed;
  inset: 0;
  background-image: ${GRAIN};
  background-size: 240px 240px;
  opacity: 0.09;
  mix-blend-mode: multiply;
  pointer-events: none;
  z-index: 0;
}
main, footer { position: relative; z-index: 1; max-width: 84rem; margin: 0 auto; padding-left: var(--margin); padding-right: var(--margin); }
main { padding-top: clamp(2.5rem, 7vw, 5.5rem); }
a { color: var(--sepia); text-decoration: underline; text-decoration-color: var(--caeruleum); text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
a:hover { color: var(--caeruleum); }
a:focus-visible { outline: 1px solid var(--sepia); outline-offset: 3px; }
header { margin-bottom: clamp(2rem, 5vw, 3.5rem); }
.eyebrow { font-family: var(--display); font-size: 0.8rem; letter-spacing: 0.4em; text-transform: uppercase; color: var(--sepia-soft); margin: 0 0 1rem; }
h1 {
  font-family: var(--display);
  font-weight: 400;
  font-size: clamp(1.9rem, 5.2vw, 3.6rem);
  line-height: 1.12;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  margin: 0;
  overflow-wrap: anywhere;
}
.rule { border: 0; border-top: 2px solid #B4432E; width: 5.5rem; margin: 1.5rem 0 1rem; }
.count { margin: 0; font-variant: small-caps; letter-spacing: 0.1em; color: var(--sepia-soft); }
h2 { font-family: var(--display); font-weight: 400; font-size: 0.85rem; letter-spacing: 0.32em; text-transform: uppercase; margin: 0 0 1.1rem; }
.palette { margin: 0 0 clamp(2.25rem, 6vw, 4rem); padding-top: 1.25rem; border-top: 1px solid var(--sepia); }
.swatches { display: flex; flex-wrap: wrap; gap: 1.25rem 1.5rem; list-style: none; margin: 0; padding: 0; }
.swatches li { display: flex; flex-direction: column; gap: 0.45rem; align-items: flex-start; }
.swatch { display: block; width: 4.5rem; height: 4.5rem; border: 1px solid var(--sepia); }
.hex { font-variant: small-caps; letter-spacing: 0.12em; font-size: 0.9rem; font-variant-numeric: lining-nums tabular-nums; }
.plates { column-count: 4; column-gap: var(--gap); }
figure { margin: 0 0 var(--gap); break-inside: avoid; page-break-inside: avoid; border: 1px solid var(--sepia); padding: 0.7rem 0.7rem 0.85rem; background: rgba(255, 250, 236, 0.5); }
.mount { border: 1px solid var(--sepia-soft); line-height: 0; background: var(--charta); }
.mount img { display: block; width: 100%; height: auto; }
figcaption { display: flex; flex-direction: column; gap: 0.15rem; margin-top: 0.7rem; font-size: 0.95rem; line-height: 1.35; overflow-wrap: anywhere; }
.num { font-variant: small-caps; letter-spacing: 0.16em; font-size: 0.95rem; font-variant-numeric: lining-nums tabular-nums; }
.title { font-style: italic; }
.by { color: var(--sepia-soft); }
.note { margin-top: 0.4rem; white-space: pre-line; }
.chips { display: flex; gap: 0.3rem; margin-top: 0.4rem; }
.chip { display: block; width: 0.8rem; height: 0.8rem; border: 1px solid var(--sepia); }
footer { padding-top: 1.25rem; padding-bottom: clamp(2.5rem, 7vw, 5rem); }
.credits-wrap { border-top: 1px solid var(--sepia); padding-top: 1.25rem; }
.credits { margin: 0; padding-left: 2.2rem; font-size: 0.95rem; line-height: 1.5; }
.credits li { padding-left: 0.4rem; margin-bottom: 0.3rem; overflow-wrap: anywhere; }
.credits li::marker { font-variant: small-caps; letter-spacing: 0.1em; font-variant-numeric: lining-nums tabular-nums; }
@media (max-width: 700px) {
  :root { --gap: 0.85rem; --margin: 1rem; }
  body { font-size: 1.0625rem; }
  main { padding-top: 1.75rem; }
  .eyebrow { letter-spacing: 0.3em; margin-bottom: 0.7rem; }
  .plates { column-count: 2; }
  figure { padding: 0.4rem 0.4rem 0.55rem; }
  figcaption { font-size: 0.85rem; margin-top: 0.5rem; }
  .num { font-size: 0.85rem; }
  .swatch { width: 3.4rem; height: 3.4rem; }
  .swatches { gap: 0.9rem 1rem; }
}
@media (max-width: 400px) {
  .plates { column-count: 1; }
}
@media print {
  body::before { display: none; }
}
`;

/** The Moodboard page of a Board: a pure function of its Sidecars. */
export function renderMoodboard(input: MoodboardInput): string {
  const name = text(input.name) ?? 'Moodboard';
  const palette = hexes(input.palette);
  const count = input.sidecars.length;
  const paletteBlock = palette.length
    ? `<section class="palette" aria-labelledby="palette-h">
  <h2 id="palette-h">Palettæ</h2>
  <ul class="swatches">
${palette.map((hex) => `    <li><span class="swatch" style="background:${esc(hex)}"></span><span class="hex">${esc(hex)}</span></li>`).join('\n')}
  </ul>
</section>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(name)} · Moodboard</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS_URL}">
<style>${CSS}</style>
</head>
<body>
<main>
<header>
  <p class="eyebrow">Moodboard</p>
  <h1>${esc(name)}</h1>
  <hr class="rule">
  <p class="count">${count} ${count === 1 ? 'ref' : 'refs'} saved</p>
</header>
${paletteBlock}
<section class="plates" aria-label="References">
${input.sidecars.map(figure).join('\n')}
</section>
</main>
<footer>
  <div class="credits-wrap">
    <h2>Fontes</h2>
    <ol class="credits">
${input.sidecars.map(credit).join('\n')}
    </ol>
  </div>
</footer>
</body>
</html>
`;
}

/**
 * Writes `<root>/<board>/moodboard.html` for the Board's saved refs. Only that one file is
 * touched: it is written beside the target under a fresh name and renamed over it, so a
 * symlink planted at `moodboard.html` is replaced, never followed.
 */
export async function writeMoodboard(
  root: string,
  board: string
): Promise<{ path: string; refs: number; palette: string[]; rebuilt?: string }> {
  // The file name comes from the checked entry: a Sidecar can say anything.
  const found = await readBoard(root, board);
  const sidecars = (found?.saved ?? []).map((s) => ({ ...s.sidecar, file: path.basename(s.path) }));
  if (!found || sidecars.length === 0) throw new RefusedError(`Board "${board}" has no saved refs`);

  const palette = mergePalettes(
    sidecars.map((s) => hexes(s.palette ?? s.ref?.palette)).filter((p) => p.length > 0)
  );

  const boardDir = found.dir;
  const target = path.join(boardDir, FILE_NAME);
  // The folder is resolved through symlinks; the file itself is only ever replaced, not followed.
  assertInside(root, boardDir);
  const existing = await lstat(target).catch(() => undefined);
  if (existing?.isDirectory()) throw new RefusedError(`${target} is a directory`);

  const html = renderMoodboard({ name: board, sidecars, palette });
  const tmp = path.join(boardDir, `${FILE_NAME}.${randomBytes(2).toString('hex')}.tmp`);
  try {
    await writeFile(tmp, html, { flag: 'wx' });
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  return { path: target, refs: sidecars.length, palette, ...(found.rebuilt ? { rebuilt: found.rebuilt } : {}) };
}
