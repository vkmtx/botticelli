<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Primeiros passos

> **Status:** pronto (M3b, #4). O servidor MCP está pronto e a v0.5.0 está publicada no GitHub. O pacote npm está planejado (M7, #8). As saídas desta página foram capturadas do servidor de verdade, contra o Pinterest ao vivo, em 2026-12-02.

## Em um minuto

Instale o servidor, adicione ao seu agente e peça referências. Em cerca de cinco minutos você vai de nada a uma contact Sheet numerada (uma folha de contato com as imagens lado a lado), algumas Refs salvas (cada Ref é uma imagem de referência) e uma página de Moodboard. Você precisa do Node 22.19 ou mais novo e de um agente que fale MCP.

## 1. Instale

```sh
curl -fLO https://github.com/vkmtx/botticelli/releases/download/v0.5.0/botticelli-0.5.0.tgz
npm install -g ./botticelli-0.5.0.tgz
```

Depois registre no seu agente. No Claude Code, a partir da pasta do seu projeto:

```sh
claude mcp add -s project botticelli -- botticelli
```

Todos os clientes aceitam a mesma entrada, `{"mcpServers":{"botticelli":{"command":"botticelli"}}}`. A página [Instalação](./install.md) traz o arquivo e os passos para Claude Desktop, Cursor, VS Code, Codex CLI e Windsurf, além de notas para Windows e de como desinstalar. Inicie o seu agente a partir da pasta do projeto: a Library (`refs/`) é criada lá.

Confira. No Claude Code, rode `/mcp`. Você deve ver o `botticelli` com quinze ferramentas: `search`, `look`, `related`, `collection`, `visual_search`, `get`, `palette`, `frames`, `save`, `remove`, `moodboard`, `library`, `health`, `login` e `logout`.

## 2. Busque, com uma Sheet

Peça ao seu agente:

> Find references for "brutalist poster typography". Portrait only, at least 600 px wide. Show me a contact sheet.

O agente chama o `search`:

```json
{
  "query": "brutalist poster typography",
  "limit": 12,
  "filters": {
    "minWidth": 600,
    "orientation": "portrait"
  },
  "sheet": true
}
```

Você recebe de volta uma lista numerada de Refs e uma imagem, a Sheet. O servidor consultou o Pinterest, descartou lojas e imagens de baixa resolução, removeu Reposts (a mesma imagem repostada), ranqueou o que sobrou e desenhou os números.

![Uma Sheet de contatos: onze referências de pôster numeradas](../assets/examples/sheet.jpg)

A parte de texto do resultado lista cada Ref (`#1`, `#2`, …) com título, tamanho, site de origem, autor e paleta. Ela também lista o que foi descartado e por quê. O `next` é um cursor para pedir mais.

## 3. Olhe de perto

Diga quais números você gostou:

> Show me 1, 2 and 3 bigger.

O agente chama o `look` com `{"refs": ["#1", "#2", "#3"], "size": "medium"}` e devolve uma nova Sheet só com essas três, rotuladas com os números que você deu.

![Uma Sheet de look: três pôsteres em tamanho médio](../assets/examples/look.jpg)

O `look` não renumera a lista, então `#4` continua sendo a mesma Ref.

## 4. Salve em um Board

> Save 1, 2 and 4 to a Board called "poster typography".

O agente chama o `save`. Este é o resultado real, resumido:

```json
{
  "board": "poster typography",
  "saved": [
    {
      "input": "#1",
      "stable": "p:9dc1",
      "title": "Habitat 67 Poster Brutalism Moshe Safdie🔺",
      "path": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png",
      "sidecarPath": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png.json",
      "bytes": 1896741
    },
    {
      "input": "#2",
      "stable": "p:e37c",
      "title": "Brick by Brick",
      "path": "/home/you/project/refs/poster-typography/02_e296c264771c9e22.jpg",
      "sidecarPath": "/home/you/project/refs/poster-typography/02_e296c264771c9e22.jpg.json",
      "bytes": 1935949
    },
    "…"
  ],
  "failed": []
}
```

As imagens agora estão no seu projeto, em `refs/poster-typography/`, cada uma com um Sidecar (o arquivo `.json` ao lado da imagem) que registra a origem, a paleta e o dhash. Salvar a mesma Ref de novo não escreve nada.

## 5. Monte o Moodboard

> Build the moodboard for that Board.

O agente chama o `moodboard` e te dá o caminho:

```json
{
  "path": "/home/you/project/refs/poster-typography/moodboard.html",
  "refs": 3,
  "palette": ["#e8eeea", "#1e1d1e", "#5b5b5b", "#96968b", "#fc719b"]
}
```

Abra `refs/poster-typography/moodboard.html` no navegador. É uma página estática com as Refs, a paleta combinada e os créditos.

![A página de Moodboard](../assets/examples/moodboard.jpg)

## Para onde ir depois

- [Receitas](./recipes.md): prompts para trabalhos comuns. Um briefing até um Moodboard, mais como este, importar um board, filtros.
- [Ferramentas](./tools.md): cada parâmetro, valor padrão e erro.
- [Configuração](./configuration.md): filtros padrão e a pasta da Library.
- [FAQ](./faq.md) e [Solução de problemas](./troubleshooting.md).

<a id="install-as-an-mcp-server"></a>

## Instalar como servidor MCP

Os passos completos estão na página [Instalação](./install.md). Resumindo: instale o tarball da release com `npm install -g` e depois adicione o comando `botticelli` ao seu cliente. Para usar um clone, rode `npm ci`, `npm run build` e depois `npm install -g .`.

## Para desenvolvedores: compile a partir de um clone

```sh
git clone https://github.com/vkmtx/botticelli.git
cd botticelli
npm ci
npm run typecheck
npm test
npm run build
```

| Script | O que faz |
|---|---|
| `npm run build` | Compila `src/` para `dist/` |
| `npm run typecheck` | `tsc --noEmit` sobre `src`, `test` e os arquivos de configuração |
| `npm test` | A suíte offline. Nunca toca a rede |
| `npm run test:live` | O teste canário ao vivo contra o Pinterest de verdade. Rode à mão |
| `node scripts/e2e.mjs` | Um search, look, save e moodboard ao vivo pelo servidor compilado, em uma pasta temporária |

## Exemplo completo: busca, filtro, dedupe, sheet

Este script faz à mão o que a ferramenta `search` faz. Salve na raiz do repositório como `example.ts` e rode com `npx tsx example.ts`.

```ts
import { writeFile } from 'node:fs/promises';
import { createPinterestSource } from './src/sources/pinterest/index.js';
import { applyFilters, decode, dedupe, dhash, palette, rank, renderSheet, type RawImage } from './src/pipeline/index.js';
import { type Ref, refId } from './src/core/types.js';

const pinterest = createPinterestSource();
const { refs } = await pinterest.search('brutalist poster typography', { limit: 24 });

const { kept, dropped } = applyFilters(refs, { minWidth: 600, orientation: 'portrait' });
console.log(`kept ${kept.length}, dropped ${dropped.length}`);

const pixels = new Map<string, RawImage>();
const prepared: Ref[] = [];
for (const ref of kept) {
  const thumb = await pinterest.fetchImage(ref.imageUrl, 'thumb');
  const raw = decode(thumb.bytes, thumb.mimeType);
  pixels.set(refId(ref), raw);
  prepared.push({ ...ref, dhash: dhash(raw), palette: palette(raw) });
}

const { kept: unique, reposts } = dedupe(prepared, { pixels });
console.log(`${reposts.length} reposts removed`);

const top = rank(unique).slice(0, 36);
const sheet = renderSheet(top.map((ref, i) => ({ image: pixels.get(refId(ref))!, label: `#${i + 1}` })));
await writeFile('sheet.jpg', sheet);
```

O `dropped` também guarda o motivo de cada Ref, como `min-width: 480 < 600` ou `blocked domain: etsy.com`. Uma busca sem login devolve Refs sem `id` de pin. Isso é normal ([Fontes](./sources.md)); um [login](./login.md) opcional dá ids reais a elas.

## Solução de problemas / FAQ

As listas completas estão em [Solução de problemas](./troubleshooting.md) e no [FAQ](./faq.md). As três mais comuns:

**O agente não lista o botticelli.** Reinicie o agente depois de adicionar e confira se o `botticelli` roda em um terminal. Veja [Solução de problemas](./troubleshooting.md#o-agente-não-lista-o-botticelli).

**O `npm ci` falha com um erro de engine.** O seu Node é mais antigo que 22.19.0. Confira com `node --version`.

**O `search` devolveu menos Refs que o meu `limit`.** A Source lê até 12 páginas para completá-lo, mas filtros muito rígidos ainda podem deixar menos. Passe o `next` como `cursor` para receber mais.
