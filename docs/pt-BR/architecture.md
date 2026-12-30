<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Arquitetura

![TAB. I — Architectura](../assets/plates/tab-i-architectura.jpg)

> **Status:** os módulos `core`, `sources/pinterest`, `sources/arena`, `pipeline`, `library`, `cache` e o servidor MCP `src/server/` estão prontos (M0 a M6). A busca do Are.na está planejada.

## Em um minuto

Toda Source devolve o mesmo formato, `Ref`. Um Pipeline que não depende da Source filtra, remove Reposts, extrai as cores e ranqueia as Refs. Uma Library salva as escolhidas em disco. Um servidor coloca uma ferramenta MCP na frente de tudo isso e liga o cache. O Pinterest não tem API pública de busca, então o adaptador do Pinterest foi feito para sobreviver a mudanças: os endpoints são dados, e os pins são achados pelo formato.

O botticelli tem uma regra: o Pipeline, a Library e o servidor só enxergam `Ref`s e `Source`s. De onde uma Ref veio não importa depois que o adaptador a devolve ([ADR 0001](../adr/0001-source-adapters.md)).

## Mapa de módulos

```mermaid
flowchart LR
  subgraph sources["src/sources"]
    pin["pinterest (built, M1)"]
    arena["arena (built, M6)"]
  end
  subgraph pipeline["src/pipeline (built, M2)"]
    filters["filters"] --> dedupe["dedupe (dhash)"] --> pal["palette"] --> rank["rank"] --> sheet["sheet"]
  end
  subgraph storage["storage"]
    lib["src/library (built, M3a)"]
    cache["src/cache (built, M3a)"]
  end
  server["src/server: MCP tools, handles (built, M3b)"]

  pin --> filters
  arena --> filters
  rank --> lib
  sheet --> server
  lib --> server
  cache --- server
  server --> pin
  server --> arena
```

| Módulo | Caminho | Papel | Status |
|---|---|---|---|
| core | `src/core/` | `Ref`, `Page`, `Capabilities` e as classes de erro | pronto (M0) |
| sources | `src/sources/` | A interface `Source`, uma pasta por adaptador e o que eles compartilham: `transport.ts` (limites de tempo, novas tentativas, leituras com teto) e `parse.ts` | interface pronta (M0), Pinterest pronto (M1), canais e blocos do Are.na prontos (M6) |
| pipeline | `src/pipeline/` | Filtros, dedupe, paleta, rank, Sheet e código de imagem em JS puro | pronto (M2) |
| library | `src/library/` | Refs salvas em disco, Sidecars, `index.json` e segurança de caminhos | pronto (M3a) |
| cache | `src/cache/` | Cache em disco com TTL e limite de tamanho | pronto (M3a). Ligado pelo servidor (M3b) |
| server | `src/server/` | Quinze ferramentas MCP, Handles de sessão, o arquivo de config e a entrada stdio | pronto (M3b, M4, M5) |

O servidor liga o cache em disco. As páginas de busca ficam em cache por 24 horas e as miniaturas por 7 dias ([Biblioteca e moodboards](./library-and-moodboards.md#o-cache)). A Source do Pinterest em si não usa o cache. A página de Moodboard é escrita por `src/library/moodboard.ts` e faz parte do módulo `library`.

Dentro de `src/server/`: `config.ts` lê o `botticelli.config.json`, `handles.ts` guarda os Handles de uma sessão, `context.ts` guarda o estado compartilhado e as chamadas com cache, `tools/read.ts` tem as sete ferramentas somente leitura, `tools/library.ts` tem `save`, `remove`, `moodboard` e `library`, `summary.ts` escolhe os campos que uma Ref listada mostra, `tools/video.ts` tem `frames`, `tools/health.ts` tem `health`, `server.ts` monta o servidor MCP a partir de um `ServerContext` (`createBotticelliServer`), e `index.ts` é a entrada stdio e a raiz de composição, onde as Sources são registradas ([Escrevendo uma Source](./writing-a-source.md#registre-a-source)). O servidor só enxerga `Ref`s e `Source`s. Ele não tem código específico de uma Source.

## A interface `Source`

Uma Source é um lugar de onde vêm Refs. Cada adaptador fica em `src/sources/<id>/` e implementa `Source` de `src/sources/types.ts`:

```ts
export interface Source {
  readonly id: SourceId;
  capabilities(): Capabilities;
  owns?(input: string): boolean; // is this URL on one of the Source's own hosts?
  prepare?(): Promise<void>; // settle what capabilities() depends on, e.g. a login file

  search(query: string, opts?: PageOptions): Promise<Page>;
  related?(ref: string, opts?: PageOptions): Promise<Page>;
  collection?(url: string, opts?: PageOptions): Promise<CollectionPage>;
  get?(ref: string): Promise<Ref>;
  visualSearch?(ref: string, opts?: VisualSearchOptions): Promise<Page>;
  fetchImage(url: string, size: ImageSize): Promise<FetchedImage>;
  fetchVideo?(url: string): Promise<FetchedVideo>;
  health?(): Promise<HealthReport>; // one small real request per Capability
  notice?(): string | undefined; // a line shown on every tool result, e.g. an expired login
  logout?(): Promise<string>; // drop the login this Source keeps, so the next call is anonymous
}
```

Regras:

- `search` e `fetchImage` são obrigatórios. O resto é opcional.
- `capabilities()` diz o que a Source consegue fazer agora. Isso pode mudar com o login.
- `owns(url)` diz se uma URL está em um dos hosts da própria Source, sem rede. O servidor manda a URL para essa Source em todas as ferramentas. Uma URL sem dona, ou um id solto, vai para a primeira Source que tem a Capability. É opcional, mas com mais de uma Source cada uma deveria ter.
- Um método opcional fica de fora quando o adaptador não tem implementação. Ele lança `CapabilityError` quando a implementação existe mas não está disponível agora (por exemplo, a busca visual sem login). `visualSearch` é o único método que sempre existe no objeto do Pinterest: ele lança `CapabilityError` até um login ser configurado.
- `fetchImage` só aceita os hosts de CDN da própria Source. Qualquer outro lança `RefusedError`. Os tamanhos são `thumb`, `medium`, `large` e `original`. O adaptador mapeia cada um para as versões da sua CDN e recua para a mais próxima.
- `fetchVideo` é opcional. Ele baixa o vídeo de arquivo único de uma Ref (`ref.video.url`: MP4 ou MP4 fragmentado, nunca HLS) para o `frames`. Só os hosts de CDN da própria Source são permitidos e o tamanho é limitado; qualquer outro lança `RefusedError`. Deixe de fora quando a Source não tem vídeo para baixar.
- `health` é opcional. Ele confere cada Capability com uma pequena requisição de verdade cada e devolve um `HealthReport` (`{ source, checks: CapabilityHealth[] }`, em `src/core/types.ts`). Ele nunca lança erro por uma checagem que falhou: a falha vai no `error` dessa checagem. A ferramenta `health` o chama em cada Source e relata `no health check` para uma Source sem ele.
- `notice` e `logout` são opcionais. `notice` devolve uma linha (nunca um segredo) que o servidor acrescenta a toda resposta de ferramenta enquanto ela existir, por exemplo um login expirado. `logout` esquece o login que a Source guarda e devolve o que aconteceu; a ferramenta `logout` o chama.
- `get` e `related` marcam um `RefusedError` como `final` quando a entrada é uma página da própria Source que não é uma Ref (a URL de um board, um link curto que não leva a lugar nenhum). O servidor então informa esse motivo. Uma recusa não final de uma URL http(s) deixa o servidor tentar a entrada como URL de imagem, que o `fetchImage` aceita ou recusa.
- As páginas trazem um cursor `next` opaco. Quem chama o devolve como `cursor`. Ele nunca é interpretado fora do adaptador.

### Capabilities

Uma Capability é uma entre `search`, `related`, `collection`, `get` e `visualSearch`. Sem login, o adaptador do Pinterest informa isto:

```ts
{ search: true, related: true, collection: true, get: true, visualSearch: false }
```

`visualSearch` é `true` quando `BOTTICELLI_PINTEREST_COOKIE_FILE` está definido e o Pinterest não recusou o login ([ADR 0004](../adr/0004-optional-login.md), [Login](./login.md)). `VisualSearchOptions` é `PageOptions` mais um `crop` opcional, uma região da imagem em frações `{ x, y, w, h }` a partir do canto superior esquerdo. A chave do cache de busca inclui as capabilities, então páginas guardadas sem login não são reaproveitadas depois do login. A tabela completa está em [Fontes](./sources.md).

### Erros

| Classe | Significado |
|---|---|
| `CapabilityError` | A Source não consegue fazer isso agora |
| `SourceError` | A Source respondeu com um erro a uma requisição. Tem um `status` opcional, parecido com HTTP |
| `NetworkError` | Não foi possível alcançar o host (DNS, TCP, TLS, timeout, um corpo travado) |
| `RefusedError` | Uma entrada foi recusada por segurança: um caminho fora da Library, um host de CDN desconhecido, um cursor inválido. `final: true` quer dizer que a entrada é uma página da própria Source e não deve ser tentada de novo como URL de imagem |

## Como uma busca flui

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent
  participant T as MCP tool search (built)
  participant S as Source.search (built)
  participant R as Endpoint registry (built)
  participant X as Transport (built)
  participant E as extractRefs (built)
  participant P as Pipeline (built)
  A->>T: search(query, filters, sheet)
  T->>S: search(query, limit, cursor, accepts)
  loop até Refs suficientes passarem nos filtros, no máximo 12 páginas
    S->>R: candidates("search")
    R-->>S: ordered Candidates
    S->>X: GET /resource/BaseSearchResource/get/
    X-->>S: JSON (or an error)
    S->>E: extractRefs(body)
    E-->>S: Refs and raw item count
  end
  S-->>T: Page of Refs, next cursor
  T->>P: thumbnails, dhash, filters, dedupe, palette, rank
  P-->>T: kept Refs, dropped with reasons
  T->>T: assign handles (#1, #2 ...)
  T->>P: renderSheet(tiles)
  P-->>T: one JPEG
  T-->>A: numbered Refs and the sheet
```

Todos os passos estão prontos. A ferramenta `search` em `src/server/tools/read.ts` encadeia todos eles. As páginas de busca vêm do cache em disco por 24 horas, e as miniaturas por 7 dias, então uma busca repetida não toca a rede. No máximo 6 miniaturas são baixadas ao mesmo tempo.

## O Pipeline

![TAB. II — Cribrum](../assets/plates/tab-ii-cribrum.jpg)

O Pipeline não depende da Source. Cada passo é uma função pura da sua entrada. Ele trabalha com miniaturas, nunca com os originais ([ADR 0003](../adr/0003-no-native-deps.md)). O servidor faz uma exceção: uma imagem já salva na Library é reduzida para o `look` ([ADR 0007](../adr/0007-saved-images-stand-for-their-refs.md)).

| Passo | Função | O que faz |
|---|---|---|
| Código de imagem | `decode`, `resize`, `encodeJpeg` | JPEG e PNG em JS puro. Recusa imagens com mais de 4096 px de lado |
| Filtros | `applyFilters` | Descarta Refs e diz por quê. Veja abaixo |
| Dedupe | `dhash`, `hamming`, `dedupe` | Hash de diferença de 64 bits da miniatura. Um Repost é uma Ref a até 6 bits de uma que já foi mantida e cujos pixels também batem |
| Paleta | `palette`, `mergePalettes` | Até 5 cores da imagem. O k-means em L\*a\*b\* sobre no máximo 64×64 pixels acha 16 grupos. Os próximos se juntam, e também os pedaços pequenos de uma mesma área granulada, quando se emendam. Os minúsculos e as misturas de borda saem, e o resto é escolhido por tamanho e diferença. `mergePalettes` monta uma paleta para um conjunto |
| Rank | `rank` | Ordenação estável sobre a ordem da Source: Refs de baixa resolução vão para o fim, e uma contagem de saves conhecida sobe uma Ref. Sem saves, a ordem é a da própria Source. Origem e tamanho não contam |
| Sheet | `renderSheet` | Uma grade em um único JPEG, com um número no canto de cada célula. No máximo 36 miniaturas, nunca acima de 1568×1568 px por padrão: escolhe as colunas que dão os maiores blocos. Com `shapeToContent`, as células tomam o formato das próprias imagens e nada é ampliado |

A ordem dos filtros é: domínio bloqueado, mídia, baixa resolução, largura mínima, orientação. O primeiro filtro que falha dá o motivo. Os domínios bloqueados por padrão são lojas e sites de banco de imagens (Payhip, Etsy, Creative Market, Envato, Gumroad, Canva, Shutterstock e parecidos). A lista está em `src/pipeline/filters.ts`.

## Camadas de resiliência do Pinterest

O Pinterest não tem API pública de busca, então o botticelli lê os mesmos recursos JSON que o site usa ([ADR 0002](../adr/0002-scraping-and-terms.md)). Eles mudam sem aviso. Quatro camadas lidam com isso. As quatro estão prontas.

```mermaid
flowchart TD
  call["A call: search, related, pin, board"] --> L1
  subgraph L1["Layer 1: endpoint registry (built, M1)"]
    c1["Candidate 1"] -->|fails| c2["Candidate 2"] -->|fails| c3["..."]
  end
  L1 --> L2["Layer 2: shape-based extraction (built, M1)"]
  L1 -->|every Candidate failed| L3["Layer 3: Hunter (built, M4)"]
  L3 -->|new Candidate, validated| L1
  L4["Layer 4: health check (built, M4)"] -->|a Capability fails| L3
  L2 --> refs["Refs"]
```

1. **Endpoints como dados.** Cada Capability tem uma lista ordenada de Candidates em `endpoints.default.json`. Se um falha, o próximo é tentado. O que funcionou é promovido e salvo.
2. **Extração pelo formato.** Os pins são achados pelo jeito que têm, não por um caminho fixo no JSON.
3. **Hunter** (pronto, M4). Abre o site de verdade em um navegador headless, descobre qual recurso ele usa agora, valida esse recurso sem o navegador e o promove. Uma vez por Capability por processo, nunca num erro de rede nem com cursor, desligado com `BOTTICELLI_HUNTER=off`. O código está em `src/sources/pinterest/hunter.ts`; o navegador é uma costura (`launchBrowser`), e o de verdade (a [ordem de abertura do navegador](./resilience.md#ordem-de-abertura-do-navegador), sempre com sandbox) só é usado quando nem um `transport` nem um `launchBrowser` é passado para `createPinterestSource`. Assim um teste com transport falso nunca abre um navegador no site ao vivo.
4. **Health** (pronto, M4). Confere cada Capability de cada Source pela ferramenta `health`. Uma checagem que falha aciona o Hunter.

Os detalhes e as regras exatas estão em [Resiliência](./resilience.md).

## Exemplo prático: uma Ref pelo sistema

Uma busca sem login por `brutalist poster typography` devolve um objeto de pin. Veja o que acontece com ele.

1. `extractRefs` acha o objeto porque ele tem um `id` e uma entrada em `images` no `i.pinimg.com`. Descarta os pins promovidos e mantém o resto.
2. `toRef`, em `src/sources/pinterest/extract.ts`, monta uma `Ref`: `source: "pinterest"`, `imageUrl` da maior imagem, `lowRes` se tiver menos de 500 px de largura, `sourceDomain` a partir do `domain` do pin. O id é anônimo (`e1_…`), então `key` é um hash da URL da imagem e `id` fica ausente.
3. `applyFilters` confere o domínio contra a lista de bloqueio e depois a mídia, a baixa resolução, a largura e a orientação. Um pin cujo `sourceDomain` é `etsy.com` é descartado com o motivo `blocked domain: etsy.com`.
4. `fetchImage(url, 'thumb')` baixa uma versão de 236 px. `decode` transforma isso em pixels.
5. `dhash` gera um hash de 16 caracteres. `dedupe` compara com as Refs já mantidas. Um hash a até 6 bits é um candidato: as duas miniaturas são então comparadas em 32×32, aceitando um pequeno corte em qualquer lado, e o conteúdo sozinho também é comparado quando o fundo é liso, porque em fundo liso logos diferentes têm hashes próximos. Se baterem, a Ref é um Repost e é descartada, com uma indicação da Ref que ela copia.
6. `palette` gera até 5 cores. `rank` deixa a Ref onde o Pinterest a colocou: esta busca não traz contagem de saves, e o pin não é de baixa resolução.
7. `renderSheet` desenha a miniatura em uma célula numerada.

Uma versão executável dos passos 4 a 7 está em [Primeiros passos](./getting-started.md#exemplo-completo-busca-filtro-dedupe-sheet).

## Solução de problemas / FAQ

**Por que um único formato `Ref` para todas as Sources?** Para que o Pipeline, a Library e o servidor nunca precisem saber qual é a Source. Um campo específico de uma Source que não se encaixa fica de fora até uma segunda Source precisar dele ([ADR 0001](../adr/0001-source-adapters.md)).

**Por que não usar `sharp` ou `canvas`?** São módulos nativos e quebram entre versões do Node e entre plataformas. As miniaturas são pequenas, então JS puro é rápido o bastante ([ADR 0003](../adr/0003-no-native-deps.md)).

**Por que o Pipeline usa miniaturas?** Uma miniatura de 236 px basta para um dhash, uma paleta e uma célula de Sheet. Isso mantém a memória e o tempo baixos.

**Uma Source pode não ter `related`?** Pode. Deixe o método de fora. A ferramenta responde com um erro claro que nomeia a Source e a Capability.

**Onde adiciono uma nova Source?** Em `src/sources/<id>/`. Veja [Escrevendo uma Source](./writing-a-source.md) e [CONTRIBUTING.md](../../CONTRIBUTING.md#adding-a-source-adapter).
