#!/usr/bin/env node
// Mirrors docs/ into a clone of the GitHub wiki (https://github.com/vkmtx/botticelli/wiki).
//
//   git clone https://github.com/vkmtx/botticelli.wiki.git ../botticelli.wiki
//   npm run wiki:sync -- ../botticelli.wiki
//   cd ../botticelli.wiki && git add -A && git commit -m "sync docs" && git push
//
//   npm run wiki:check                       # validate links and anchors, write nothing
//   node scripts/sync-wiki.mjs --check --allow-missing   # same, while pages are still landing
//
// docs/ is the source of truth; never edit the wiki by hand.
//
// Pages
//   docs/<slug>.md              → <Slug>                  docs/getting-started.md → Getting-Started
//   docs/pt-BR/<slug>.md        → <Slug>-pt-BR            docs/pt-BR/tools.md → Tools-pt-BR
//   docs/adr/NNNN-<slug>.md     → ADR-NNNN-<Slug>
//   docs/README.md              → Home                    (the single source of the wiki home)
//   README.pt-BR.md             → Home-pt-BR
//   CONTRIBUTING, CHANGELOG, SECURITY, SUPPORT, CODE_OF_CONDUCT, CONTEXT (repo root) → same names
//   docs/wiki/_Sidebar.md, _Footer.md → copied as they are (written with wiki page names, so
//   the check sees every target). docs/wiki/Home.md is ignored: edit docs/README.md instead.
//
// Rewriting: repo links become wiki page names. From a PT page a link to a page that has a
// -pt-BR twin goes to the twin. Fenced and inline code are left alone; link titles are kept.
// Images under docs/assets/** are copied to <wiki>/assets/** and linked relatively; copies no
// longer referenced are removed (nothing else outside assets/ is touched). Other images use
// raw.githubusercontent.com on `dev`, other repo files point at the `dev` blob on GitHub.
// Every page that has a pair gets a language switch line on top. Text between
// <!-- repo-only:start --> and <!-- repo-only:end --> stays in the repo and is left out of the wiki.
//
// --check: write nothing, no out dir needed. Every internal link must reach an existing page,
// every #anchor a heading (GitHub slug rules), every asset an existing file. Exit 1 with the
// list otherwise. English user pages without a PT pair only warn. --allow-missing turns missing
// pages and assets into notes (anchors stay errors), for runs while other pages are being written.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'vkmtx/botticelli';
const BRANCH = 'dev';
const RAW = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/`;
const BLOB = `https://github.com/${REPO}/blob/${BRANCH}/`;
const PT = '-pt-BR';
const IMAGE = /\.(png|jpe?g|gif|svg|webp)$/i;
const ACRONYMS = { faq: 'FAQ', adr: 'ADR', mcp: 'MCP' };
const ROOT_PAGES = [
  'CONTRIBUTING.md',
  'CHANGELOG.md',
  'SECURITY.md',
  'SUPPORT.md',
  'CODE_OF_CONDUCT.md',
  'CONTEXT.md',
];
/** English pages a reader lands on first; they should have a Portuguese pair. */
const USER_PAGES = [
  'Home',
  'Install',
  'Getting-Started',
  'Tools',
  'Recipes',
  'FAQ',
  'Troubleshooting',
];

/** getting-started → Getting-Started */
const pageName = (slug) =>
  slug
    .split(/[-_]/)
    .map((w) => ACRONYMS[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('-');

/** Repo-relative path of a markdown file → wiki page name, or null when it is not mirrored. */
function nameFor(p) {
  if (p === 'docs/README.md' || p === 'README.md') return 'Home';
  if (p === 'README.pt-BR.md' || p === 'docs/pt-BR/README.md') return `Home${PT}`;
  if (ROOT_PAGES.includes(p)) return pageName(p.slice(0, -3));
  let m = /^docs\/pt-BR\/([^/]+)\.md$/.exec(p);
  if (m) return pageName(m[1]) + PT;
  m = /^docs\/adr\/(\d{4})-([^/]+)\.md$/.exec(p);
  if (m) return `ADR-${m[1]}-${pageName(m[2])}`;
  m = /^docs\/([^/]+)\.md$/.exec(p);
  if (m) return pageName(m[1]);
  return null;
}

const isPtSource = (file) => file === 'README.pt-BR.md' || file.startsWith('docs/pt-BR/');

/**
 * Apply `fn` to prose only: fenced blocks pass through untouched, and so do inline code spans
 * unless `inline` is false (headings keep their code text, it is part of the slug).
 */
function mapProse(text, fn, inline = true) {
  const protectInline = (chunk) =>
    inline
      ? chunk
          .split(/(`[^`\n]*`)/)
          .map((part, i) => (i % 2 ? part : fn(part)))
          .join('')
      : fn(chunk);
  const out = [];
  let chunk = [];
  let fence = null;
  const flush = () => {
    if (chunk.length) out.push(protectInline(chunk.join('\n')));
    chunk = [];
  };
  for (const line of text.split('\n')) {
    if (fence) {
      out.push(line);
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = /^\s*(`{3,}|~{3,})/.exec(line);
    if (open) {
      flush();
      fence = open[1];
      out.push(line);
      continue;
    }
    chunk.push(line);
  }
  flush();
  return out.join('\n');
}

/** GitHub heading slugs of a page, in order, with -1, -2 suffixes for repeats. */
function headingSlugs(text) {
  const raw = [];
  const explicit = []; // <a id="…"> / <a name="…">: GitHub keeps these as anchors verbatim
  mapProse(text, (prose) => {
    for (const line of prose.split('\n')) {
      const atx = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
      if (atx) raw.push(atx[1]);
      for (const h of line.matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi)) raw.push(h[1]);
      for (const a of line.matchAll(/<a\s[^>]*?\b(?:id|name)="([^"]+)"/gi)) explicit.push(a[1]);
    }
    return prose;
  }, false);
  const seen = new Map();
  const slugs = new Set();
  for (const r of raw) {
    // strip tags until none is left (a single pass can leave `<<a>a>` behind)
    let untagged = r.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
    for (let prev = ''; prev !== untagged; ) {
      prev = untagged;
      untagged = untagged.replace(/<[^>]+>/g, '');
    }
    const base = untagged
      .replace(/[`*~]/g, '')
      // `_` is emphasis only at a word edge; inside a word (visual_search) it stays
      .replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, '$1')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '')
      .replace(/ /g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    slugs.add(n ? `${base}-${n}` : base);
  }
  for (const id of explicit) slugs.add(id.toLowerCase()); // links are matched case-insensitively
  return slugs;
}

const LINK = /(\]\()\s*(<[^>]+>|[^)\s]+)((?:\s+(?:"[^"]*"|'[^']*'))?\s*\))/g;
const IMG_SRC = /(<img[^>]*?\ssrc=")([^"]+)(")/g;
const A_HREF = /(<a[^>]*?\shref=")([^"]+)(")/g;

/** Collect every file under `dir` as paths relative to it, '/'-separated. */
function walk(dir, base = dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) files.push(...walk(p, base));
    else files.push(relative(base, p).replace(/\\/g, '/'));
  }
  return files;
}

/**
 * Build every wiki page in memory.
 * @returns {{ pages: Map<string,string>, assets: Map<string,string>, links: {page:string,target:string}[] }}
 */
function render(root) {
  const sources = []; // { file, page, wikiNative }
  const add = (file, page, wikiNative = false) => {
    if (existsSync(join(root, file))) sources.push({ file, page, wikiNative });
  };
  add('docs/README.md', 'Home');
  add('README.pt-BR.md', `Home${PT}`);
  for (const f of ROOT_PAGES) add(f, nameFor(f));
  for (const dir of ['docs', 'docs/pt-BR', 'docs/adr']) {
    if (!existsSync(join(root, dir))) continue;
    for (const f of readdirSync(join(root, dir)).sort()) {
      const file = `${dir}/${f}`;
      const name = f.endsWith('.md') && f !== 'README.md' ? nameFor(file) : null;
      if (name) add(file, name);
    }
  }
  if (existsSync(join(root, 'docs/wiki'))) {
    for (const f of readdirSync(join(root, 'docs/wiki')).sort()) {
      if (f.endsWith('.md') && f !== 'Home.md') add(`docs/wiki/${f}`, f.slice(0, -3), true);
    }
  }

  const names = new Set(sources.map((s) => s.page));
  const assets = new Map(); // wiki-relative path → absolute source
  const links = [];

  /** Rewrite one link target found in `fromFile` (repo-relative). */
  const rewrite = (target, fromFile, wikiNative, page) => {
    const bare = target.replace(/^<|>$/g, '');
    const record = (value) => {
      links.push({ page, target: value });
      return value;
    };
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(bare)) return target;
    if (bare.startsWith('#')) return record(bare);
    const [path, hash] = bare.split('#');
    const suffix = hash ? `#${hash}` : '';
    if (wikiNative && /^[A-Za-z0-9][\w-]*$/.test(path)) return record(bare);
    const repoPath = normalize(join(dirname(fromFile), path)).replace(/\\/g, '/');
    let name = nameFor(repoPath);
    if (name) {
      if (isPtSource(fromFile) && !name.endsWith(PT) && names.has(name + PT)) name += PT;
      return record(name + suffix);
    }
    if (IMAGE.test(repoPath)) {
      if (repoPath.startsWith('docs/assets/')) {
        const rel = repoPath.slice('docs/'.length);
        assets.set(rel, join(root, repoPath));
        return record(rel);
      }
      return RAW + repoPath;
    }
    return BLOB + repoPath + suffix;
  };

  const pages = new Map();
  for (const { file, page, wikiNative } of sources) {
    let text = readFileSync(join(root, file), 'utf8').replace(
      /<!-- repo-only:start -->[\s\S]*?<!-- repo-only:end -->\n*/g,
      '',
    );
    if (page === `Home${PT}`) {
      // The hand-written switch is replaced by the generated one below.
      text = text.replace(
        /<div align="center">\s*\n\s*\[English\]\([^)]*\) · Português\s*\n\s*<\/div>\s*\n+/,
        '',
      );
    }
    text = mapProse(text, (prose) =>
      prose
        .replace(LINK, (_, a, t, b) => a + rewrite(t, file, wikiNative, page) + b)
        .replace(IMG_SRC, (_, a, t, b) => a + rewrite(t, file, wikiNative, page) + b)
        .replace(A_HREF, (_, a, t, b) => a + rewrite(t, file, wikiNative, page) + b),
    );
    const twin = page.endsWith(PT) ? page.slice(0, -PT.length) : page + PT;
    if (!wikiNative && names.has(twin)) {
      const line = page.endsWith(PT)
        ? `[English](${twin}) · **Português**`
        : `**English** · [Português](${twin})`;
      text = `${line}\n\n${text}`;
    }
    pages.set(page, text);
  }
  return { pages, assets, links };
}

/** Validate links, anchors, assets and pairs. Returns { errors, allowed, warnings }. */
function validate(root, { pages, links }, allowMissing) {
  const errors = [];
  const allowed = [];
  const warnings = [];
  const slugs = new Map([...pages].map(([name, text]) => [name, headingSlugs(text)]));
  const missing = (msg) => (allowMissing ? allowed : errors).push(msg);
  const anchorOk = (page, hash) => slugs.get(page)?.has(decodeURIComponent(hash).toLowerCase());
  const seen = new Set();
  for (const { page, target } of links) {
    const key = `${page}\u0000${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (target.startsWith('assets/')) {
      if (!existsSync(join(root, 'docs', target)))
        missing(`${page}: image ${target} does not exist (docs/${target})`);
      continue;
    }
    const [name, hash] = target.split('#');
    const dest = name === '' ? page : name;
    if (!pages.has(dest)) {
      missing(`${page}: link to page ${dest} (${target}), which does not exist`);
      continue;
    }
    if (hash && !anchorOk(dest, hash)) errors.push(`${page}: link ${target} has no heading #${hash} in ${dest}`);
  }
  for (const p of USER_PAGES) {
    if (pages.has(p) && !pages.has(p + PT)) warnings.push(`${p} has no Portuguese pair (${p}${PT})`);
  }
  return { errors, allowed, warnings };
}

/**
 * Sync docs into a wiki clone, or validate them.
 * @param {{ root: string, out?: string, check?: boolean, allowMissing?: boolean }} opts
 * @returns {{ written: string[], removed: string[], assets: string[], assetsRemoved: string[],
 *   errors: string[], warnings: string[], allowed: string[] }}
 */
export function syncWiki({ root, out, check = false, allowMissing = false }) {
  const built = render(root);
  const verdict = validate(root, built, allowMissing);
  const report = { written: [], removed: [], assets: [], assetsRemoved: [], ...verdict };
  if (check) return report;
  if (!out) throw new Error('syncWiki needs an out directory unless check is set');
  mkdirSync(out, { recursive: true });

  // Drop wiki pages that no longer have a source, so renames and removals propagate.
  const expected = new Set([...built.pages.keys()].map((p) => `${p}.md`));
  for (const f of readdirSync(out)) {
    if (f.endsWith('.md') && !expected.has(f)) {
      unlinkSync(join(out, f));
      report.removed.push(f);
    }
  }
  for (const [page, text] of built.pages) {
    writeFileSync(join(out, `${page}.md`), text);
    report.written.push(`${page}.md`);
  }

  // Images: copy what is referenced and exists, prune what is not (inside assets/ only).
  for (const [rel, src] of built.assets) {
    if (!existsSync(src)) continue;
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    copyFileSync(src, join(out, rel));
    report.assets.push(rel);
  }
  const keep = new Set(report.assets);
  for (const rel of walk(join(out, 'assets'), out)) {
    if (keep.has(rel)) continue;
    unlinkSync(join(out, rel));
    report.assetsRemoved.push(rel);
  }
  const prune = (dir) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) if (statSync(join(dir, f)).isDirectory()) prune(join(dir, f));
    if (dir !== out && readdirSync(dir).length === 0) rmdirSync(dir);
  };
  prune(join(out, 'assets'));
  return report;
}

function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--') && a !== '--root'));
  const rootAt = argv.indexOf('--root');
  const args = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--root');
  const root =
    rootAt >= 0
      ? resolve(argv[rootAt + 1])
      : resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const check = flags.has('--check');
  const out = args[0] ? resolve(args[0]) : undefined;
  if (!check && (!out || !existsSync(join(out, '.git')))) {
    console.error(
      'usage: npm run wiki:sync -- <path to a clone of botticelli.wiki.git>\n' +
        '       npm run wiki:check [-- --allow-missing]',
    );
    process.exit(1);
  }
  const r = syncWiki({ root, out, check, allowMissing: flags.has('--allow-missing') });
  for (const f of r.removed) console.log(`removed ${f}`);
  for (const f of r.assetsRemoved) console.log(`removed ${f}`);
  for (const w of r.warnings) console.warn(`warn: ${w}`);
  for (const a of r.allowed) console.warn(`missing (allowed): ${a}`);
  if (r.errors.length) {
    console.error(`${r.errors.length} broken link(s)${check ? '' : ' (synced anyway; run wiki:check)'}:`);
    for (const e of r.errors) console.error(`  ${e}`);
    if (check) process.exit(1);
  }
  if (check) console.log('wiki links ok');
  else console.log(`wrote ${r.written.length} pages and ${r.assets.length} images to ${relative(process.cwd(), out) || '.'}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
