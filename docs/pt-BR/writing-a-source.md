<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Escrevendo uma Source

> **Status:** pronto (M0). A interface `Source` e as regras abaixo estão em `src/`. Dois adaptadores as seguem: o Pinterest (M1) e o Are.na (M6).

## Em um minuto

Uma Source é um lugar de onde vêm Refs. Para adicionar uma, você escreve uma pasta, `src/sources/<id>/`, que implementa a interface `Source` e devolve `Ref`s. Você testa com um `Transport` falso. Você registra em `src/server/index.ts`. O Pipeline, a Library e as ferramentas MCP não mudam. Esta página percorre cada passo com um adaptador pequeno que você pode copiar.

## Antes de começar

1. Leia o [CONTEXT.md](../../CONTEXT.md) e use os termos dele exatamente como estão.
2. Leia o [ADR 0001](../adr/0001-source-adapters.md) (um adaptador por Source) e o [ADR 0003](../adr/0003-no-native-deps.md) (sem dependências nativas).
3. Abra uma issue dizendo quais Capabilities o adaptador vai ter. Se ele tomar uma decisão, como a forma de fazer login, escreva um ADR ([Decisões](../decisions.md#how-to-write-an-adr)).
4. Crie a branch a partir de `dev`. Chame-a de `feat/<id>`. O escopo do commit é o id da Source (por exemplo, `feat(arena): …`).

Duas restrições moldam o código:

- **Sem dependências nativas** ([ADR 0003](../adr/0003-no-native-deps.md)). Use chamadas no estilo `fetch` pelo `Transport`, e JS puro. Uma nova dependência de runtime precisa de uma justificativa no pull request.
- **Testes offline.** Nenhum teste unitário toca a rede ([CONTRIBUTING.md](../../CONTRIBUTING.md#tests)).

## A interface

A interface está em `src/sources/types.ts`. Os tipos compartilhados que ela usa estão em `src/core/types.ts`.

```ts
export interface Source {
  readonly id: SourceId;
  capabilities(): Capabilities;
  owns?(input: string): boolean; // is this URL on one of the Source's own hosts?
  prepare?(): Promise<void>; // settle what capabilities() depends on, e.g. a login file
  whyNot?(capability: Capability): string | undefined; // por que está desligada e o que liga

  search(query: string, opts?: PageOptions): Promise<Page>;
  related?(ref: string, opts?: PageOptions): Promise<Page>;
  collection?(url: string, opts?: PageOptions): Promise<CollectionPage>;
  get?(ref: string, opts?: ReadOptions): Promise<Ref>;
  visualSearch?(ref: string, opts?: VisualSearchOptions): Promise<Page>;
  fetchImage(url: string, size: ImageSize, opts?: ReadOptions): Promise<FetchedImage>;
  fetchVideo?(url: string, opts?: ReadOptions): Promise<FetchedVideo>;
  health?(opts?: ReadOptions): Promise<HealthReport>; // one small real request per Capability
}
```

`search` e `fetchImage` são obrigatórios. O resto é opcional.

`fetchVideo` é opcional. Ele baixa o vídeo de arquivo único de uma Ref (`ref.video.url`: MP4 ou MP4 fragmentado, nunca HLS) para o `frames`. Só os hosts de CDN da própria Source são permitidos e o tamanho é limitado; qualquer outro lança `RefusedError`. Deixe de fora quando a Source não tem vídeo para baixar.

`capabilities()` devolve cinco booleanos, um por método opcional mais `search`:

```ts
interface Capabilities {
  search: boolean;
  related: boolean;
  collection: boolean;
  get: boolean;
  visualSearch: boolean;
}
```

| Capability | Método | O que recebe | Devolve |
|---|---|---|---|
| `search` | `search(query, opts)` | Texto livre | `Page` |
| `related` | `related(ref, opts)` | A URL de uma página, um link curto ou o id da própria Source | `Page` |
| `collection` | `collection(url, opts)` | A URL ou o slug de uma coleção | `CollectionPage` (uma `Page` mais informações de `collection`) |
| `get` | `get(ref)` | A URL de uma página ou um id | Uma `Ref` |
| `visualSearch` | `visualSearch(ref, opts)` | Um pin desta Source (a URL de uma página, um link curto ou o id da própria Source), mais um crop opcional | `Page` |

`PageOptions` tem `limit`, `cursor`, `signal` ([regra 9](#9-pare-quando-a-chamada-for-cancelada)), `media` (`any`, `image` ou `video`) e `accepts`, um teste que o servidor passa com os filtros dele: só as Refs que passam contam para o `limit`, e você devolve também as outras que leu no caminho, no lugar delas, para o servidor poder dizer por que cada uma saiu. Um adaptador pode ignorar o `accepts`, como o esqueleto abaixo: os resultados dele só ficam menores quando os filtros descartam Refs. `VisualSearchOptions` é `PageOptions` mais `crop`, uma região da imagem em frações `{ x, y, w, h }` a partir do canto superior esquerdo. O servidor confere o crop antes de chamar você. Uma `Page` é `{ refs, next?, partial? }`. O `next` fica ausente no fim de um feed. Use `partial: true` quando uma página seguinte falhou e você devolve o que já tinha lido: o `next` então retoma na página que falhou, e o servidor não guarda o resultado em cache.

O `owns(url)` diz ao servidor quais URLs são suas ([Registre a Source](#registre-a-source)).

O `prepare()` é opcional. Implemente quando `capabilities()` depender de algo que você lê sob demanda, como um arquivo de login. O servidor espera por ele antes de usar `capabilities()` na chave do cache de busca, e um erro ali faz a chamada falhar.

Uma `Ref` precisa de `source` (o seu id), `key` e `imageUrl`. Todo o resto é opcional. Preencha o que a Source der. Não preencha `palette` nem `dhash`: quem preenche é o Pipeline.

## As regras

### 1. Informe só o que funciona agora

`capabilities()` diz o que a Source consegue fazer neste momento. O servidor confere isso antes de chamar um método. `requireCapability`, em `src/server/context.ts`, lança um `CapabilityError` quando a Capability é `false` ou quando o método não existe. Mantenha os dois de acordo.

O servidor não chama um método que foi informado como desligado, então diga o porquê em `whyNot(capability)`: o texto termina o erro que o agente lê (`<id> cannot <capability>: <reason>`). Diga o que liga, como a ferramenta `login`. Devolva `undefined` quando não houver o que acrescentar, e nunca um segredo.

### 2. Deixe o método de fora, ou lance `CapabilityError`

- O adaptador não tem implementação nenhuma: **deixe o método de fora** e informe `false`. O objeto não tem essa propriedade.
- A implementação existe mas não está disponível agora (por exemplo, precisa de login): informe `false` e, se o método ainda estiver lá, lance `CapabilityError(source, capability, reason)`.

Não devolva uma página vazia para dizer "não consigo". Uma página vazia quer dizer "sem resultados".

### 3. `fetchImage` só fala com a sua própria CDN

`fetchImage` aceita apenas os hosts de CDN da própria Source, por HTTPS. Qualquer outro lança `RefusedError` **antes** de qualquer requisição. O servidor chama `fetchImage` para cada miniatura, com URLs que vieram de uma `Ref`, e para URLs que um agente colou. Essa checagem é a única coisa que impede uma requisição a um host que a Source não controla.

- Compare o nome do host inteiro, não o final do texto. `img.example.test.evil.test` não é `img.example.test`.
- Recuse um redirecionamento para fora dos hosts permitidos. O Pinterest usa `redirect: 'error'` nos downloads.
- Confira o tipo de conteúdo (`image/*`) e limite o tamanho.
- Mapeie os quatro tamanhos (`thumb`, `medium`, `large`, `original`) para as versões da CDN. Recue para a mais próxima que responder. As miniaturas são o que o Pipeline usa ([ADR 0003](../adr/0003-no-native-deps.md)).

### 4. Os cursores são opacos

`Page.next` é uma string que quem chama devolve como `cursor`. Nada fora do seu adaptador a interpreta. O `limit` pode mudar entre uma página e o `next` dela (o servidor pede só as Refs que faltam), então um número de página não basta: pularia ou repetiria Refs. Codifique o que precisar (um offset, um bookmark mais quantas Refs daquela página já foram devolvidas) e valide na volta. Um cursor que não decodifica lança `RefusedError`. O Pinterest faz isso em `decodeCursor`, em `src/sources/pinterest/pinterest.ts`.

### 5. Marque como `final` as suas próprias páginas que não são Refs

Quando `get` ou `related` recebe uma URL da **sua própria Source** que não é uma Ref, como a URL de um board, lance `RefusedError` com `{ final: true }`:

```ts
throw new RefusedError(`${url} is a board, not a ref`, { final: true });
```

As ferramentas que recebem uma Ref (`look`, `save`, `palette`) chamam `get` primeiro. Se `get` recusa uma URL http(s) sem `final`, o servidor trata a URL como uma imagem simples, e o `fetchImage` então aceita ou recusa. `final: true` diz "esta é uma página minha, informe o motivo, não tente de novo como imagem". Sem isso, o agente vê um erro confuso sobre hosts. A recusa de algo que não é seu continua não final.

### 6. Use os erros compartilhados

| Classe | Lance quando |
|---|---|
| `CapabilityError` | A Source não consegue fazer isso agora |
| `SourceError` | A Source respondeu com um erro a uma requisição. Passe o `status` HTTP quando tiver |
| `NetworkError` | Não foi possível alcançar o host (DNS, TCP, TLS, timeout, um corpo travado) |
| `RefusedError` | Uma entrada é recusada por segurança: um cursor inválido, um host de CDN desconhecido, um caminho fora da Library, uma busca vazia |

Nunca ponha um cookie, token ou outro segredo em uma mensagem. O servidor devolve a mensagem ao agente.

### 7. Mapeie para `Ref` com cuidado

- `key` é estável dentro da Source. Use o id da própria Source quando ele puder ser consultado de novo. Senão, faça o hash da URL da imagem.
- Defina `id` e `pageUrl` só quando a Source puder consultar a Ref de novo. Os ids anônimos `e1_…` do Pinterest não são definidos.
- Defina `lowRes` quando a maior imagem tiver menos de 500 px de largura.
- `sourceLink` e `sourceDomain` são de onde a imagem veio. Não são a sua Source.
- Campos específicos da Source que não cabem em `Ref` ficam fora do formato público, até uma segunda Source precisar deles ([ADR 0001](../adr/0001-source-adapters.md)).

### 8. Deixe o trabalho do Pipeline para o Pipeline

Não filtre, não remova Reposts, não ranqueie nem monte paletas no adaptador. Devolva o que a Source deu. Se o adaptador precisar descartar algo (o Pinterest descarta anúncios), diga isso em [Fontes](./sources.md).

### 9. Pare quando a chamada for cancelada

Toda leitura recebe `opts.signal`: em `PageOptions` para `search`, `related`, `collection` e `visualSearch`, em `ReadOptions` para `get`, `fetchImage`, `fetchVideo` e `health`. Ele é abortado quando o cliente MCP cancela a chamada, quando o timeout dele a encerra ou quando a conexão fecha. Depois de abortado, não comece mais nenhum pedido e rejeite com `signal.reason` (`signal.throwIfAborted()` faz as duas coisas). Passe o sinal para o `Transport` como `{ signal }` para que um pedido em andamento também termine. O servidor nunca o coloca numa chave de cache e não guarda no cache a página de uma chamada cancelada.

## Um adaptador mínimo

Este adaptador tem `search` com cursor e `fetchImage` com a checagem de CDN. Ele deixa de fora `related`, `collection`, `get` e `visualSearch`. Salve como `src/sources/example/index.ts`. A API por trás dele é inventada.

```ts
import { NetworkError, RefusedError, SourceError } from '../../core/errors.js';
import type { Capabilities, FetchedImage, ImageSize, Page, PageOptions, ReadOptions, Ref, Transport } from '../../core/types.js';
import type { Source } from '../types.js';

const ID = 'example';
const API = 'https://api.example.test';
const CDN_HOST = 'img.example.test';
const IMAGE_LIMIT = 30 * 1024 * 1024;
const DEFAULT_LIMIT = 20;

export interface ExampleOptions {
  /** The network seam. Tests pass a fake. */
  transport?: Transport;
}

interface ApiItem {
  id: string;
  image: string;
  width?: number;
  height?: number;
  title?: string;
}

/** The cursor is ours: base64url of `{ offset }`. Callers pass it back and never read it. */
const encodeCursor = (offset: number): string => Buffer.from(JSON.stringify({ offset })).toString('base64url');

function decodeCursor(raw: string): number {
  try {
    const value: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const offset = (value as { offset?: unknown } | null)?.offset;
    if (typeof offset === 'number' && Number.isInteger(offset) && offset >= 0) return offset;
  } catch {
    // fall through to the refusal
  }
  throw new RefusedError('Not a cursor from this source. Pass `next` back unchanged.');
}

function toRef(item: ApiItem): Ref {
  const ref: Ref = {
    source: ID,
    key: item.id,
    id: item.id,
    pageUrl: `https://example.test/items/${item.id}`,
    imageUrl: item.image,
  };
  if (item.title) ref.title = item.title;
  if (item.width !== undefined) ref.width = item.width;
  if (item.height !== undefined) ref.height = item.height;
  if (item.width !== undefined && item.width < 500) ref.lowRes = true;
  return ref;
}

export function createExampleSource(opts: ExampleOptions = {}): Source {
  const transport: Transport = opts.transport ?? ((url, init) => fetch(url, init));

  /** One request. A refused connection becomes a NetworkError; an HTTP error becomes a SourceError. */
  async function send(url: string, signal?: AbortSignal): Promise<Response> {
    signal?.throwIfAborted(); // a cancelled call starts no request
    let res: Response;
    try {
      res = await transport(url, signal ? { signal } : {});
    } catch (err) {
      signal?.throwIfAborted(); // a cancel is not a network error
      const host = new URL(url).hostname;
      throw new NetworkError(host, `Network error reaching ${host}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new SourceError(ID, `${url} answered HTTP ${res.status}`, res.status);
    return res;
  }

  return {
    id: ID,

    // Report only what works right now. The optional methods below are left out on purpose.
    capabilities(): Capabilities {
      return { search: true, related: false, collection: false, get: false, visualSearch: false };
    },

    // The server sends a URL here when it is on one of our own hosts. The whole host name, never a suffix.
    owns(input: string): boolean {
      try {
        return ['example.test', CDN_HOST].includes(new URL(input).hostname);
      } catch {
        return false;
      }
    },

    async search(query: string, pageOpts: PageOptions = {}): Promise<Page> {
      const q = query.trim();
      if (!q) throw new RefusedError('A search needs a query');
      const offset = pageOpts.cursor ? decodeCursor(pageOpts.cursor) : 0;
      const limit = pageOpts.limit ?? DEFAULT_LIMIT;
      const url = `${API}/search?q=${encodeURIComponent(q)}&offset=${offset}&limit=${limit}`;
      const res = await send(url, pageOpts.signal);
      const body = (await res.json()) as { items?: ApiItem[]; has_more?: boolean };
      const refs = (body.items ?? []).map(toRef);
      return { refs, ...(body.has_more ? { next: encodeCursor(offset + refs.length) } : {}) };
    },

    async fetchImage(url: string, _size: ImageSize, readOpts: ReadOptions = {}): Promise<FetchedImage> {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new RefusedError(`"${url}" is not a URL`);
      }
      // Only this Source's own CDN, over HTTPS. Anything else is refused before a request is made.
      if (parsed.protocol !== 'https:' || parsed.hostname !== CDN_HOST) {
        throw new RefusedError(`${url} is not an https ${CDN_HOST} URL. Only this source's CDN is allowed.`);
      }
      // A real adapter maps `_size` onto the CDN's renditions and falls back to the nearest one.
      const res = await send(parsed.href, readOpts.signal);
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (!type.startsWith('image/')) {
        throw new RefusedError(`${url} answered with ${type || 'no content type'}, not an image`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > IMAGE_LIMIT) throw new RefusedError(`${url} is over the 30 MB limit`);
      return { bytes, mimeType: type, url: parsed.href };
    },
  };
}
```

Notas sobre o adaptador mínimo:

- `createExampleSource` recebe um `transport`. Esse é o ponto de entrada dos testes. O padrão é `fetch`.
- `send` transforma uma conexão que falhou em `NetworkError` e um erro HTTP em `SourceError`.
- Ele usa o `Transport` diretamente. Um adaptador de verdade também precisa de um limite de tempo em cada requisição e de um limite de tamanho em cada corpo. Use `createHttp`, de `src/sources/transport.ts`, que todos os adaptadores compartilham.
- `fetchImage` ignora `_size`. Um de verdade o mapeia para as versões da CDN.
- Exporte a factory e os tipos das suas opções pelo `index.ts` do adaptador.

## Testes

Escreva o teste primeiro. Rode e veja uma **asserção** falhar. Se o teste importa um símbolo que ainda não existe, adicione o export como um stub (ele lança um erro, ou devolve um valor errado) para que o teste carregue e falhe em uma asserção, não em um módulo ausente.

Teste a Source na sua fronteira pública, com um `Transport` falso, como o `test/pinterest/` faz:

- Um `Transport` falso é uma função `(url, init) => Promise<Response>`. Ele registra as URLs que lhe pediram, para que um teste possa afirmar que um host recusado **não causou nenhuma requisição**. Veja `cdn()` em `test/pinterest/image.test.ts` e `fake()` em `test/pinterest/failover.test.ts`.
- As respostas reais ficam em `test/fixtures/<id>/`, enxutas, sem nada pessoal. `test/pinterest/helpers.ts` tem um carregador `fixture()` e pequenos construtores (`json`, `img`).
- Tudo o que for escrito em disco vai para uma pasta temporária (veja `tmpFile` nos mesmos helpers).
- Use `it.each` para listas de entradas recusadas.

O que cobrir:

1. `capabilities()` informa exatamente o que funciona, e os métodos omitidos estão ausentes.
2. `search` devolve `Ref`s com os campos que você mapeia, e um cursor `next`.
3. O cursor busca a próxima página, e um cursor que não é seu é recusado sem requisição.
4. Cada método opcional que você implementa, incluindo uma recusa `final: true` para as suas páginas que não são Refs.
5. Um erro HTTP vira `SourceError` com o seu `status`. Um transport que lança vira `NetworkError`.
6. `fetchImage` recusa uma URL http simples, outro host e um host parecido, sem requisição. Ele aceita a sua CDN e devolve os bytes.

Um arquivo de teste para o adaptador mínimo:

```ts
import { describe, expect, it } from 'vitest';
import { NetworkError, RefusedError, SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createExampleSource } from '../../src/sources/example/index.js';

const item = (id: string) => ({ id, image: `https://img.example.test/${id}.jpg`, width: 1200, height: 1600, title: `Item ${id}` });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Records every URL and answers with `reply`. */
function fake(reply: (url: string) => Response | Promise<Response>) {
  const asked: string[] = [];
  const transport: Transport = async (url) => {
    asked.push(url);
    return reply(url);
  };
  return { asked, src: createExampleSource({ transport }) };
}

describe('search', () => {
  it('returns Refs and an opaque next cursor, and the cursor fetches page 2', async () => {
    const t = fake((url) => json({ items: [item(url.includes('offset=1') ? 'b' : 'a')], has_more: !url.includes('offset=1') }));
    const first = await t.src.search('poster', { limit: 1 });
    expect(first.refs.map((r) => r.key)).toEqual(['a']);
    expect(first.next).toBeTypeOf('string');
    const second = await t.src.search('poster', { limit: 1, cursor: first.next });
    expect(second.refs.map((r) => r.key)).toEqual(['b']);
    expect(second.next).toBeUndefined();
    expect(t.asked[1]).toContain('offset=1');
  });

  it('refuses a cursor that is not ours', async () => {
    const t = fake(() => json({ items: [] }));
    await expect(t.src.search('poster', { cursor: 'nope' })).rejects.toBeInstanceOf(RefusedError);
    expect(t.asked).toEqual([]);
  });

  it('turns an HTTP error into a SourceError with the status', async () => {
    const t = fake(() => json({}, 503));
    await expect(t.src.search('poster')).rejects.toMatchObject({ name: 'SourceError', status: 503 });
    await expect(t.src.search('poster')).rejects.toBeInstanceOf(SourceError);
  });

  it('turns a transport failure into a NetworkError', async () => {
    const t = fake(() => {
      throw new Error('ECONNREFUSED');
    });
    await expect(t.src.search('poster')).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('capabilities', () => {
  it('reports search only and leaves the other methods out', () => {
    const { src } = fake(() => json({}));
    expect(src.capabilities()).toEqual({ search: true, related: false, collection: false, get: false, visualSearch: false });
    expect('related' in src).toBe(false);
  });
});

describe('fetchImage', () => {
  it.each([
    ['plain http', 'http://img.example.test/a.jpg'],
    ['another host', 'https://evil.test/a.jpg'],
    ['a lookalike host', 'https://img.example.test.evil.test/a.jpg'],
  ])('refuses %s without a request', async (_name, url) => {
    const t = fake(() => new Response(new Uint8Array(4), { headers: { 'content-type': 'image/jpeg' } }));
    await expect(t.src.fetchImage(url, 'thumb')).rejects.toBeInstanceOf(RefusedError);
    expect(t.asked).toEqual([]);
  });

  it('downloads from its own CDN', async () => {
    const t = fake(() => new Response(new Uint8Array(4), { headers: { 'content-type': 'image/jpeg' } }));
    const img = await t.src.fetchImage('https://img.example.test/a.jpg', 'thumb');
    expect(img.mimeType).toBe('image/jpeg');
    expect(img.bytes.byteLength).toBe(4);
  });
});
```

Rode só o seu arquivo enquanto trabalha:

```sh
npx vitest run test/example
```

Depois adicione um teste ao vivo em `test/live/<id>.test.ts` e rode à mão com `npm run test:live`. Ele não faz parte do `npm test` nem do CI.

## Registre a Source

O servidor é montado em um único lugar, a raiz de composição, `src/server/index.ts`. Adicione a sua factory a `sources`:

```ts
import { createExampleSource } from '../sources/example/index.js';

const server = createBotticelliServer({
  sources: [createPinterestSource(), createExampleSource()],
  // …
});
```

Nada mais em `src/server/` nomeia uma Source. Ele só enxerga `Source`s ([ADR 0001](../adr/0001-source-adapters.md)). A ordem do array importa em dois lugares:

- `search` vai para toda Source cuja Capability `search` é `true`, a menos que a chamada liste `sources`.
- `related` e `get` que recebem um Handle vão para a Source daquela Ref. Em todas as ferramentas, uma URL vai para a Source cujo `owns(url)` diz que ela está em um dos seus hosts. Qualquer outra coisa (um id solto, uma URL sem dona) vai para a **primeira** Source do array que tem a Capability.

Então implemente `owns`: verdadeiro para uma URL nos seus próprios hosts (páginas, links curtos, CDN), sem rede, comparando o nome do host inteiro. Ele só é opcional para que uma instalação com uma Source funcione sem ele.

Com mais de uma Source, o `search` ranqueia cada uma sozinha e elas se revezam, porque as notas não se comparam entre Sources (só algumas contam saves). Uma Source que falha aparece em `failed`, e as outras ainda respondem.

## Documentação para atualizar

No mesmo pull request:

| Arquivo | Mudança |
|---|---|
| [Fontes](./sources.md) | Uma seção para a Source: tabela de Capabilities, entradas aceitas, limites, hosts. Uma linha na matriz de Capabilities |
| [CONTEXT.md](../../CONTEXT.md) | Adicione a Source à linha **Source** |
| [Glossário](../glossary.md) | O mesmo, na entrada Source |
| [Arquitetura](./architecture.md) | O mapa de módulos, se a Source estiver pronta |
| [Configuração](./configuration.md) | Uma linha para cada nova variável de ambiente |
| [Privacidade e termos](./privacy-and-terms.md) | Cada novo host com o qual o código fala, e o que é enviado |
| [CONTRIBUTING.md](../../CONTRIBUTING.md) | O id da Source na tabela de escopos de commit. Isso faz parte do pull request |
| [SECURITY.md](../../SECURITY.md) | Os hosts permitidos, se o escopo de SSRF os listar |
| `CHANGELOG.md` | Uma entrada em `## [Unreleased]` |
| [Roadmap](../roadmap.md) | O status do marco |

Uma funcionalidade pronta diz `built (Mx)`. O trabalho planejado diz `planned`. Descreva como funcionando só o que existe em `src/`.

## Checklist

- [ ] Uma issue nomeia as Capabilities. Existe um ADR se a Source decide algo.
- [ ] Um teste falhou primeiro. `npm run typecheck`, `npm run lint` e `npm test` passam.
- [ ] `capabilities()` bate com os métodos que existem.
- [ ] `fetchImage` recusa todo host que não é da própria Source, antes de uma requisição.
- [ ] `owns` só é verdadeiro para os seus próprios hosts, comparando o nome inteiro.
- [ ] Os cursores são opacos e validados.
- [ ] As suas próprias páginas que não são Refs são recusadas com `{ final: true }`.
- [ ] Nenhum segredo em uma mensagem, um log, uma fixture ou no diff.
- [ ] Nenhuma dependência nativa.
- [ ] O Pipeline, a Library e o servidor funcionam com a Source sem nenhuma mudança.
- [ ] A documentação da tabela acima está atualizada.

## Solução de problemas / FAQ

**Posso deixar `related` de fora?** Pode. Deixe o método de fora e informe `related: false`. A ferramenta responde com um erro que nomeia a Source e a Capability.

**A minha Source precisa de login para um método.** Informe `false` enquanto não houver sessão. Lance `CapabilityError` com o motivo se o método ainda estiver no objeto. O login é opcional e o segredo nunca passa por um chat ([ADR 0004](../adr/0004-optional-login.md)).

**O servidor diz que `visualSearch` não está disponível.** A ferramenta `visual_search` só chama `visualSearch` quando `capabilities().visualSearch` é `true`. Informe `true` quando a Source tiver uma sessão que consiga fazer isso, e `false` antes. Lance `CapabilityError` com o motivo se o método for chamado sem ela.

**Onde coloco o código que dois adaptadores compartilham?** Em `src/sources/`: `transport.ts` tem as regras de rede e `parse.ts` os pequenos leitores de entrada não confiável. Nunca importe da pasta de outro adaptador.

**Onde está um adaptador de verdade?** `src/sources/arena/` é o pequeno, sobre uma API pública: `arena.ts` (a `Source`), `blocks.ts` (transformar JSON em `Ref`s), `images.ts` (hosts e tamanhos) e os testes em `test/arena/`. `src/sources/pinterest/` é o grande, com login e endpoints que mudam.
