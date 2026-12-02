#!/usr/bin/env node
// Mirrors docs/ into a clone of the GitHub wiki (https://github.com/vkmtx/botticelli/wiki).
//
//   git clone https://github.com/vkmtx/botticelli.wiki.git ../botticelli.wiki
//   npm run wiki:sync -- ../botticelli.wiki
//   cd ../botticelli.wiki && git add -A && git commit -m "sync docs" && git push
//
// docs/ is the source of truth; never edit the wiki by hand. Pages come from docs/*.md plus
// the root CONTRIBUTING, CHANGELOG, SECURITY and CODE_OF_CONDUCT. Home, _Sidebar and _Footer come
// from docs/wiki/. Links are rewritten to wiki page names; images and other repo files point at
// the `dev` branch on GitHub, because the wiki does not serve files from the main repo.
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'vkmtx/botticelli';
const BRANCH = 'dev';
const RAW = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/`;
const BLOB = `https://github.com/${REPO}/blob/${BRANCH}/`;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2];
if (!out || !existsSync(join(out, '.git'))) {
  console.error('usage: npm run wiki:sync -- <path to a clone of botticelli.wiki.git>');
  process.exit(1);
}

/** docs/getting-started.md → Getting-Started */
const pageName = (file) =>
  basename(file, '.md')
    .split(/[-_]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('-');

// repo-relative path → wiki page name
const pages = new Map();
for (const f of readdirSync(join(root, 'docs'))) {
  if (f.endsWith('.md') && f !== 'README.md') pages.set(`docs/${f}`, pageName(f));
}
for (const f of ['CONTRIBUTING.md', 'CHANGELOG.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md']) {
  if (existsSync(join(root, f))) pages.set(f, pageName(f));
}
pages.set('docs/README.md', 'Home');
pages.set('README.md', 'Home');

const IMAGE = /\.(png|jpe?g|gif|svg|webp)$/i;

/** Rewrite one link target found in `fromFile` (repo-relative). */
function rewrite(target, fromFile) {
  if (/^(https?:|mailto:|#)/.test(target)) return target;
  const [path, hash] = target.split('#');
  const repoPath = normalize(join(dirname(fromFile), path)).replace(/\\/g, '/');
  if (pages.has(repoPath)) return pages.get(repoPath) + (hash ? `#${hash}` : '');
  if (IMAGE.test(repoPath)) return RAW + repoPath;
  return BLOB + repoPath + (hash ? `#${hash}` : '');
}

function convert(text, fromFile) {
  return text
    .replace(/(!?\[[^\]]*\]\()([^)\s]+)(\))/g, (_, a, t, b) => a + rewrite(t, fromFile) + b)
    .replace(/(<img[^>]*\ssrc=")([^"]+)(")/g, (_, a, t, b) => a + rewrite(t, fromFile) + b)
    .replace(/(<a[^>]*\shref=")([^"]+)(")/g, (_, a, t, b) => a + rewrite(t, fromFile) + b);
}

// Drop wiki pages that no longer have a source, so renames and removals propagate.
const expected = new Set([...pages.values()].filter((p) => p !== 'Home').map((p) => `${p}.md`));
for (const f of readdirSync(join(root, 'docs/wiki'))) if (f.endsWith('.md')) expected.add(f);
for (const f of readdirSync(out)) {
  if (f.endsWith('.md') && !expected.has(f)) {
    unlinkSync(join(out, f));
    console.log(`removed ${f}`);
  }
}

let written = 0;
for (const [file, page] of pages) {
  if (page === 'Home') continue;
  writeFileSync(join(out, `${page}.md`), convert(readFileSync(join(root, file), 'utf8'), file));
  written++;
}
for (const f of readdirSync(join(root, 'docs/wiki'))) {
  if (!f.endsWith('.md')) continue;
  const file = `docs/wiki/${f}`;
  writeFileSync(join(out, f), convert(readFileSync(join(root, file), 'utf8'), file));
  written++;
}
console.log(`wrote ${written} pages to ${relative(process.cwd(), out) || '.'}`);
