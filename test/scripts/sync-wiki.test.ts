import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/sync-wiki.mjs', import.meta.url));

interface Report {
  written: string[];
  removed: string[];
  assets: string[];
  assetsRemoved: string[];
  errors: string[];
  warnings: string[];
  allowed: string[];
}
type SyncWiki = (opts: {
  root: string;
  out?: string;
  check?: boolean;
  allowMissing?: boolean;
}) => Report;

async function load(): Promise<SyncWiki> {
  const mod = (await import(/* @vite-ignore */ SCRIPT)) as { syncWiki: SyncWiki };
  return mod.syncWiki;
}

let tmp: string;
let root: string;
let out: string;

function put(base: string, rel: string, body: string | Buffer): void {
  const p = join(base, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
}
const repo = (files: Record<string, string>) => {
  for (const [rel, body] of Object.entries(files)) put(root, rel, body);
};
const page = (name: string) => readFileSync(join(out, `${name}.md`), 'utf8');
const pages = () => readdirSync(out).filter((f) => f.endsWith('.md'));

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sync-wiki-'));
  root = join(tmp, 'repo');
  out = join(tmp, 'wiki');
  mkdirSync(root, { recursive: true });
  mkdirSync(out, { recursive: true });
  put(root, 'docs/README.md', '# Home\n');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('PT-BR pages', () => {
  it('maps docs/pt-BR/<slug>.md to <Page>-pt-BR and README.pt-BR.md to Home-pt-BR', async () => {
    const syncWiki = await load();
    repo({
      'docs/getting-started.md': '# Getting started\n',
      'docs/pt-BR/getting-started.md': '# Primeiros passos\n',
      'docs/faq.md': '# FAQ\n',
      'docs/pt-BR/faq.md': '# FAQ\n',
      'README.pt-BR.md': '# botticelli\n',
    });
    syncWiki({ root, out });
    expect(pages()).toEqual(
      expect.arrayContaining([
        'Getting-Started.md',
        'Getting-Started-pt-BR.md',
        'FAQ.md',
        'FAQ-pt-BR.md',
        'Home.md',
        'Home-pt-BR.md',
      ]),
    );
    expect(pages().some((f) => /pt-Br|\.pt/.test(f))).toBe(false);
  });

  it('resolves links between PT pages to the -pt-BR page when it exists', async () => {
    const syncWiki = await load();
    repo({
      'docs/tools.md': 'See [guide](./getting-started.md) and [arch](./architecture.md).\n',
      'docs/getting-started.md': '# Getting started\n',
      'docs/architecture.md': '# Architecture\n',
      'docs/pt-BR/tools.md':
        'Veja [guia](../getting-started.md#x) e [arq](../architecture.md) e [home](../../README.pt-BR.md).\n',
      'docs/pt-BR/getting-started.md': '# Primeiros passos\n',
      'README.pt-BR.md': '# botticelli\n\nVeja [ferramentas](./docs/tools.md).\n',
    });
    syncWiki({ root, out });
    expect(page('Tools')).toContain('[guide](Getting-Started)');
    expect(page('Tools-pt-BR')).toContain('[guia](Getting-Started-pt-BR#x)');
    // no PT pair for architecture: falls back to the English page
    expect(page('Tools-pt-BR')).toContain('[arq](Architecture)');
    expect(page('Tools-pt-BR')).toContain('[home](Home-pt-BR)');
    expect(page('Home-pt-BR')).toContain('[ferramentas](Tools-pt-BR)');
  });
});

describe('language switch', () => {
  it('prepends one switch line on both pages of a pair, none on unpaired pages', async () => {
    const syncWiki = await load();
    repo({
      'docs/tools.md': '# Tools\n',
      'docs/pt-BR/tools.md': '# Ferramentas\n',
      'docs/sources.md': '# Sources\n',
      'README.pt-BR.md': '# botticelli\n',
    });
    syncWiki({ root, out });
    expect(page('Tools').split('\n')[0]).toBe('**English** · [Português](Tools-pt-BR)');
    expect(page('Tools-pt-BR').split('\n')[0]).toBe('[English](Tools) · **Português**');
    expect(page('Home').split('\n')[0]).toBe('**English** · [Português](Home-pt-BR)');
    expect(page('Home-pt-BR').split('\n')[0]).toBe('[English](Home) · **Português**');
    expect(page('Sources')).not.toContain('Português');
  });

  it('replaces the hand-written switch of README.pt-BR.md instead of doubling it', async () => {
    const syncWiki = await load();
    repo({
      'README.pt-BR.md':
        '<div align="center">\n\n[English](README.md) · Português\n\n</div>\n\n# botticelli\n',
    });
    syncWiki({ root, out });
    const body = page('Home-pt-BR');
    expect(body.match(/Português/g)).toHaveLength(1);
    expect(body).toContain('# botticelli');
  });
});

describe('ADRs and root pages', () => {
  it('mirrors ADRs as ADR-NNNN-Slug and resolves links to them', async () => {
    const syncWiki = await load();
    repo({
      'docs/adr/0001-source-adapters.md': '# 0001. One adapter\n',
      'docs/adr/0003-no-native-deps.md': '# 0003. No native deps\n',
      'docs/architecture.md': 'See [ADR 1](./adr/0001-source-adapters.md).\n',
      'docs/adr/0002-scraping.md': 'Back to [3](./0003-no-native-deps.md) and [arch](../architecture.md).\n',
    });
    syncWiki({ root, out });
    expect(pages()).toEqual(
      expect.arrayContaining([
        'ADR-0001-Source-Adapters.md',
        'ADR-0002-Scraping.md',
        'ADR-0003-No-Native-Deps.md',
      ]),
    );
    expect(page('Architecture')).toContain('[ADR 1](ADR-0001-Source-Adapters)');
    expect(page('ADR-0002-Scraping')).toContain('(ADR-0003-No-Native-Deps)');
    expect(page('ADR-0002-Scraping')).toContain('(Architecture)');
  });

  it('mirrors SUPPORT.md and CONTEXT.md and names acronym pages in capitals', async () => {
    const syncWiki = await load();
    repo({
      'SUPPORT.md': '# Support\n',
      'CONTEXT.md': '# Domain language\n',
      'CODE_OF_CONDUCT.md': '# Code\n',
      'docs/faq.md': 'Ask [support](../SUPPORT.md) or read [context](../CONTEXT.md).\n',
    });
    syncWiki({ root, out });
    expect(pages()).toEqual(
      expect.arrayContaining(['Support.md', 'Context.md', 'Code-Of-Conduct.md', 'FAQ.md']),
    );
    expect(page('FAQ')).toContain('[support](Support)');
    expect(page('FAQ')).toContain('[context](Context)');
  });
});

describe('link rewriting', () => {
  it('leaves fenced code and inline code untouched', async () => {
    const syncWiki = await load();
    const body = [
      'Outside [a](./b.md).',
      '',
      '```md',
      '[inside](./b.md) <img src="./x.png">',
      '```',
      '',
      '~~~',
      '[tilde](./b.md)',
      '~~~',
      '',
      'Inline `[code](./b.md)` and [real](./b.md).',
      '',
    ].join('\n');
    repo({ 'docs/a.md': body, 'docs/b.md': '# B\n' });
    syncWiki({ root, out });
    const got = page('A');
    expect(got).toContain('Outside [a](B).');
    expect(got).toContain('[inside](./b.md) <img src="./x.png">');
    expect(got).toContain('[tilde](./b.md)');
    expect(got).toContain('Inline `[code](./b.md)` and [real](B).');
  });

  it('supports links with a title and keeps the title', async () => {
    const syncWiki = await load();
    repo({
      'docs/a.md': 'See [b](./b.md "The B page") and [c](./b.md#sec \'single\').\n',
      'docs/b.md': '# B\n\n## Sec\n',
    });
    syncWiki({ root, out });
    expect(page('A')).toContain('[b](B "The B page")');
    expect(page('A')).toContain("[c](B#sec 'single')");
  });

  it('drops <!-- repo-only --> sections from the wiki (and from the check)', async () => {
    const syncWiki = await load();
    repo({
      'docs/a.md':
        'Keep.\n\n<!-- repo-only:start -->\nHidden [x](./nope.md)\n<!-- repo-only:end -->\n\nAlso keep.\n',
    });
    const r = syncWiki({ root, out });
    expect(page('A')).not.toContain('Hidden');
    expect(page('A')).toContain('Keep.');
    expect(page('A')).toContain('Also keep.');
    expect(r.errors).toEqual([]);
  });

  it('points other repo files at GitHub blob URLs', async () => {
    const syncWiki = await load();
    repo({ 'docs/a.md': '[src](../src/core/types.ts) [lic](../LICENSE)\n' });
    syncWiki({ root, out });
    expect(page('A')).toContain('(https://github.com/vkmtx/botticelli/blob/dev/src/core/types.ts)');
    expect(page('A')).toContain('(https://github.com/vkmtx/botticelli/blob/dev/LICENSE)');
  });
});

describe('images', () => {
  const png = Buffer.from([137, 80, 78, 71, 1, 2, 3]);

  it('copies referenced images into out/assets and links them relatively', async () => {
    const syncWiki = await load();
    put(root, 'docs/assets/plates/x.jpg', png);
    put(root, 'docs/assets/brand/mark.png', png);
    put(root, 'docs/assets/unused.png', png);
    repo({
      'docs/a.md':
        '![x](assets/plates/x.jpg)\n\n<img src="./assets/brand/mark.png" width="3">\n',
      'docs/wiki/_Sidebar.md': '<img src="../assets/brand/mark.png">\n',
    });
    syncWiki({ root, out });
    expect(page('A')).toContain('![x](assets/plates/x.jpg)');
    expect(page('A')).toContain('<img src="assets/brand/mark.png" width="3">');
    expect(page('_Sidebar')).toContain('<img src="assets/brand/mark.png">');
    expect(readFileSync(join(out, 'assets/plates/x.jpg'))).toEqual(png);
    expect(existsSync(join(out, 'assets/brand/mark.png'))).toBe(true);
    expect(existsSync(join(out, 'assets/unused.png'))).toBe(false);
    expect(page('A')).not.toContain('raw.githubusercontent');
  });

  it('removes copied images that are no longer referenced, only inside out/assets', async () => {
    const syncWiki = await load();
    put(out, 'assets/old/gone.jpg', 'old');
    put(out, 'keep.png', 'mine');
    put(root, 'docs/assets/a.png', png);
    repo({ 'docs/a.md': '![x](assets/a.png)\n' });
    const r = syncWiki({ root, out });
    expect(existsSync(join(out, 'assets/old/gone.jpg'))).toBe(false);
    expect(existsSync(join(out, 'assets/old'))).toBe(false);
    expect(existsSync(join(out, 'keep.png'))).toBe(true);
    expect(existsSync(join(out, 'assets/a.png'))).toBe(true);
    expect(r.assetsRemoved).toEqual(['assets/old/gone.jpg']);
  });

  it('falls back to a raw URL for images outside docs/assets', async () => {
    const syncWiki = await load();
    put(root, 'src/pic.png', png);
    repo({ 'docs/a.md': '![x](../src/pic.png)\n' });
    syncWiki({ root, out });
    expect(page('A')).toContain(
      '(https://raw.githubusercontent.com/vkmtx/botticelli/dev/src/pic.png)',
    );
  });

  it('removes wiki pages that no longer have a source', async () => {
    const syncWiki = await load();
    put(out, 'Stale.md', 'old');
    repo({ 'docs/a.md': '# A\n' });
    const r = syncWiki({ root, out });
    expect(existsSync(join(out, 'Stale.md'))).toBe(false);
    expect(r.removed).toEqual(['Stale.md']);
  });
});

describe('--check', () => {
  it('writes nothing and needs no out dir', async () => {
    const syncWiki = await load();
    put(root, 'docs/assets/a.png', 'x');
    repo({ 'docs/a.md': '[b](./b.md) ![i](assets/a.png)\n', 'docs/b.md': '# B\n' });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toEqual([]);
    expect(readdirSync(out)).toEqual([]);
  });

  it('reports links to missing pages', async () => {
    const syncWiki = await load();
    repo({ 'docs/a.md': '[b](./install.md) [ok](./c.md)\n', 'docs/c.md': '# C\n' });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('A');
    expect(r.errors[0]).toContain('Install');
  });

  it('matches anchors against GitHub heading slugs', async () => {
    const syncWiki = await load();
    repo({
      'docs/a.md': [
        '[ok1](./b.md#palette--pigmenta) [ok2](./b.md#in-one-minute-1) [ok3](./b.md#code-thing)',
        '[ok4](./b.md#what-is-it) [ok5](#self-ok) [ok6](./b.md#ünï-ok)',
        '[bad](./b.md#nope) [bad2](#missing-self)',
        '',
        '## Self ok',
        '',
      ].join('\n'),
      'docs/b.md': [
        '# B',
        '## Palette — *Pigmenta*',
        '## In one minute',
        '## In one minute',
        '## `code` thing',
        '## [What](./a.md) is it?',
        '<h2>Ünï ok</h2>',
        '```',
        '## not a heading',
        '```',
        '',
      ].join('\n'),
    });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toHaveLength(2);
    expect(r.errors.join('\n')).toContain('#nope');
    expect(r.errors.join('\n')).toContain('#missing-self');
  });

  it('accepts an explicit <a id> or <a name> anchor', async () => {
    const syncWiki = await load();
    repo({
      'docs/a.md': '[ok](./b.md#install-as-an-mcp-server) [ok2](./b.md#legacy) [bad](./b.md#absent)\n',
      'docs/b.md': '# B\n\n<a id="install-as-an-mcp-server"></a>\n## Instalar\n\n<a name="legacy"></a>\n',
    });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toHaveLength(1);
    expect(r.errors.join('\n')).toContain('#absent');
  });

  it('matches an explicit <a id> with capitals the way it is written', async () => {
    const syncWiki = await load();
    repo({
      'docs/a.md': '[ok](./b.md#Setup-Step) [ok2](#Local-Id)\n\n<a id="Local-Id"></a>\n',
      'docs/b.md': '# B\n\n<a id="Setup-Step"></a>\n',
    });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toEqual([]);
  });

  it('drops underscore emphasis from a heading slug but keeps snake_case', async () => {
    const syncWiki = await load();
    repo({
      'docs/a.md':
        '[ok](./b.md#use-emphasis-here) [ok2](./b.md#visual_search) [ok3](./b.md#use-visual_search-now)\n',
      'docs/b.md': '# B\n\n## Use _emphasis_ here\n\n## `visual_search`\n\n## Use visual_search now\n',
    });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toEqual([]);
  });

  it('does not take a heading inside a code fence as an anchor', async () => {
    const syncWiki = await load();
    repo({
      'docs/a.md': '[x](./b.md#not-a-heading)\n',
      'docs/b.md': '```\n## not a heading\n```\n',
    });
    expect(syncWiki({ root, check: true }).errors).toHaveLength(1);
  });

  it('checks wiki-native pages (sidebar) written with page names', async () => {
    const syncWiki = await load();
    repo({
      'docs/wiki/_Sidebar.md': '[Tools](Tools) [PT](Tools-pt-BR) [Faq](FAQ)\n',
      'docs/tools.md': '# Tools\n',
    });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toHaveLength(2);
    const allowed = syncWiki({ root, check: true, allowMissing: true });
    expect(allowed.errors).toEqual([]);
    expect(allowed.allowed).toHaveLength(2);
  });

  it('flags a missing asset, and allows it with allowMissing', async () => {
    const syncWiki = await load();
    repo({ 'docs/a.md': '![s](assets/examples/sheet.jpg)\n' });
    expect(syncWiki({ root, check: true }).errors).toHaveLength(1);
    expect(syncWiki({ root, check: true, allowMissing: true }).errors).toEqual([]);
  });

  it('allowMissing does not excuse a broken anchor', async () => {
    const syncWiki = await load();
    repo({ 'docs/a.md': '[x](./b.md#nope)\n', 'docs/b.md': '# B\n' });
    expect(syncWiki({ root, check: true, allowMissing: true }).errors).toHaveLength(1);
  });

  it('warns, without failing, about English user pages with no PT pair', async () => {
    const syncWiki = await load();
    repo({
      'docs/tools.md': '# Tools\n',
      'docs/recipes.md': '# Recipes\n',
      'docs/pt-BR/tools.md': '# Ferramentas\n',
      'docs/architecture.md': '# Architecture\n',
    });
    const r = syncWiki({ root, check: true });
    expect(r.errors).toEqual([]);
    const w = r.warnings.join('\n');
    expect(w).toContain('Recipes');
    expect(w).toContain('Home');
    expect(w).not.toContain('Tools');
    expect(w).not.toContain('Architecture');
  });
});

describe('CLI', () => {
  const cli = (...args: string[]) => {
    try {
      const stdout = execFileSync('node', [SCRIPT, ...args, '--root', root], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { code: 0, stdout };
    } catch (e) {
      const err = e as { status: number; stdout: string; stderr: string };
      return { code: err.status, stdout: err.stdout + err.stderr };
    }
  };

  it('--check exits 1 and lists broken links', () => {
    repo({ 'docs/a.md': '[b](./nope.md) [c](./b.md#zzz)\n', 'docs/b.md': '# B\n' });
    const r = cli('--check');
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('Nope');
    expect(r.stdout).toContain('#zzz');
  });

  it('--check exits 0 when clean, and --allow-missing excuses missing pages', () => {
    repo({ 'docs/a.md': '[b](./b.md)\n', 'docs/b.md': '# B\n' });
    expect(cli('--check').code).toBe(0);
    repo({ 'docs/a.md': '[b](./later.md)\n' });
    expect(cli('--check').code).toBe(1);
    expect(cli('--check', '--allow-missing').code).toBe(0);
  });

  it('sync refuses an out dir that is not a git clone', () => {
    const r = cli(out);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('usage');
  });

  it('sync writes into a git clone', () => {
    mkdirSync(join(out, '.git'));
    repo({ 'docs/a.md': '# A\n' });
    const r = cli(out);
    expect(r.code).toBe(0);
    expect(existsSync(join(out, 'A.md'))).toBe(true);
    expect(existsSync(join(out, 'Home.md'))).toBe(true);
  });
});
