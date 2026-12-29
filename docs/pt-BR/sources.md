<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Fontes

> **Status:** Pinterest sem login está pronto (M1). Pinterest com login está pronto (M5, #6). Are.na está planejado (M6, #7).

## Em um minuto

O Pinterest funciona sem login: search, related (um salto), boards e detalhes de pin. Visual search e related encadeado precisam de um [login](./login.md) opcional, que está pronto. Are.na está planejado: os canais e blocos públicos dele podem ser lidos sem token, e a busca precisa do token de uma conta Premium. Rode `capabilities()` em uma Source para ver o que ela consegue fazer agora.

Uma Source é um lugar de onde vêm as Refs. Cada Source diz o que sabe fazer por meio de `capabilities()`. Uma Capability pode depender de login. `whyNot(capability)` diz o que falta: sem login, a Source Pinterest explica ali como fazer login para o `visualSearch` e para o `related` a partir de um resultado de busca.

## Matriz de Capabilities

O que é cada método da interface `Source`, se um adapter é obrigado a ter, o que o adapter do Pinterest declara hoje e qual ferramenta MCP o usa. O código está em `src/sources/types.ts` e `src/sources/pinterest/pinterest.ts`.

| Método | Capability | Obrigatório | Pinterest hoje | Usado por |
|---|---|---|---|---|
| `search` | `search` | sim | `true` | `search` |
| `related` | `related` | não | `true` (só com pin ids reais. Sem login, isso quer dizer um salto) | `related` |
| `collection` | `collection` | não | `true` (boards públicos) | `collection` |
| `get` | `get` | não | `true` (só com pin ids reais) | `get`, e `look`, `save` e `palette` para resolver uma URL ou id |
| `visualSearch` | `visualSearch` | não | `true` quando há um arquivo de cookie e o Pinterest não recusou o login, senão `false`. O método sempre existe no objeto | `visual_search` |
| `fetchImage` | nenhuma | sim | sempre disponível. Só `*.pinimg.com` | toda ferramenta que mostra ou salva uma imagem |

`fetchVideo` é um método opcional de `Source` que baixa o vídeo de arquivo único de uma Ref para o `frames` (MP4 ou MP4 fragmentado, nunca HLS). Ele só busca na CDN da própria Source, o tamanho é limitado, e a Source Pinterest o tem.

## De onde vêm os padrões

Duas camadas definem quantas Refs uma chamada devolve, e os números não são os mesmos.

| Camada | `search` | `related` | `collection` | `visual_search` | Definido em |
|---|---|---|---|---|---|
| O adapter do Pinterest, quando você o chama pelo código sem `limit` | 20 | 20 | 25 | 20 | `DEFAULT_LIMIT` em `src/sources/pinterest/pinterest.ts` |
| As ferramentas MCP, quando a chamada não traz `limit` | 24 | 24 | 24 | 24 | `search.limit` no [`botticelli.config.json`](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson), padrão 24 |

As ferramentas MCP sempre passam um `limit` ao adapter, então os 20 e 25 do adapter nunca valem pelo servidor. Eles valem para um script que chama `createPinterestSource()` direto. Um `limit` explícito vence nas duas camadas. As ferramentas aceitam de 1 a 100.

## Capabilities

| Capability | Pinterest, sem login | Pinterest, com login | Are.na |
|---|---|---|---|
| `search` | sim (pronto, M1) | sim, com pin ids reais (pronto, M5) | planejado (M6). Precisa do token de uma conta Premium |
| `related` | sim, um salto. Precisa de um link de pin real ou id numérico (pronto, M1) | encadeado a partir dos resultados de busca (pronto, M5) | fora do plano da v1 |
| `collection` | sim, boards públicos (pronto, M1) | boards públicos. Boards privados: não testado | channels, sem precisar de token (planejado, M6) |
| `get` | sim, com um link de pin real ou id numérico (pronto, M1) | sim, também em resultados de busca (pronto, M5) | blocks, sem precisar de token (planejado, M6) |
| `visualSearch` | não. Responde 401 | sim, um pin mais um crop opcional (pronto, M5. Testado em 2026-12-05) | não |

O que foi medido em 2026-12-02, a partir do plano e dos ADRs:

- Os resultados de busca, de board e de related sem login não trazem pin id real (visto em capturas ao vivo em 2026-12-02). Por isso `related` em um Handle desses resultados é recusado com "… has no page of its own to look up". Passe um link de pin (`pinterest.com/pin/<id>/`), um link `pin.it` ou o id numérico. Encadear `related` a partir de resultados de busca precisa de um [login](./login.md) (M5), que dá pin ids reais.
- `RelatedPinFeedResource` funciona sem login. `RelatedModulesResource` precisa de login.
- `VisualSearchFlashlightUnifiedResource` responde 401 sem login. Com login funciona (testado em 2026-12-05).
- 30 buscas seguidas e 10 em paralelo, sem login, não foram bloqueadas.

## Pinterest

Pronto no M1. Lê os recursos JSON de `www.pinterest.com` sem navegador e sem login ([ADR 0002](../adr/0002-scraping-and-terms.md)).

### O que você pode passar

| Entrada | Formas aceitas |
|---|---|
| Pin (`related`, `get`, `visualSearch`) | Um id numérico. Uma URL `pinterest.<tld>/pin/<id>/` em qualquer domínio regional do Pinterest. Um link curto `pin.it` |
| Board (`collection`) | `https://www.pinterest.com/<user>/<board>/` em qualquer domínio regional do Pinterest, ou `<user>/<board>`. Seções de board não são suportadas: um link que passa do board é recusado e o erro diz o link do board. As páginas do próprio Pinterest (`/pin/…`, `/search/…`, `/ideas/…`, `/today/…`, `/settings/…`) e as abas de um perfil (`/<user>/_saved/`) são recusadas com "is not a board" antes de qualquer requisição |
| Id anônimo | Um id `e1_…`, quando aparece, é recusado com um `CapabilityError` que diz o que fazer. Resultados sem id nenhum são recusados com "… has no page of its own to look up" |

Uma URL de pin pode trazer um slug antes do id (`/pin/<slug>--<id>`). O id é extraído.

### Links curtos `pin.it`

O adapter segue um link curto à mão, um salto por vez: `pin.it`, depois o redirecionamento do próprio Pinterest, depois a página do pin. Todo salto precisa ser HTTPS e ficar em `pin.it` ou em um host real do Pinterest. No máximo 5 requisições são feitas. Um link que sai do Pinterest, entra em loop ou não leva a um pin é recusado com um `RefusedError`.

### Cursores

`search`, `related` e `collection` devolvem `next` quando existem mais Refs. Passe-o de volta como `cursor` na mesma chamada. Trate-o como opaco. Ele guarda o endpoint que o emitiu, o bookmark que busca uma página e quantas Refs dessa página você já recebeu, então nenhuma página é cortada e perdida.

Um cursor que não vem desta Source é recusado. Uma chamada com cursor só tenta o Candidate de endpoint que o emitiu, porque um bookmark pertence a um só recurso. Quando esse endpoint não está mais em uso, o cursor é recusado: faça a chamada de novo sem ele ([Resiliência](./resilience.md#regras-de-failover)).

Uma chamada lê no máximo 12 páginas. Quando o adapter é chamado pelo código sem `limit`, o padrão é 20 para `search` e `related`, e 25 para `collection`. As ferramentas MCP usam `search.limit` no lugar ([De onde vêm os padrões](#de-onde-vêm-os-padrões)). Anúncios (pins promovidos) são descartados.

### Tamanhos de imagem

`fetchImage(url, size)` reescreve o trecho de tamanho de uma URL `i.pinimg.com`:

| `size` | Tenta, em ordem |
|---|---|
| `thumb` | `236x`, `474x`, `736x`, `originals` |
| `medium` | `474x`, `736x`, `originals` |
| `large` | `1200x`, `736x`, `originals` |
| `original` | `originals` |

Se nenhuma das versões responder, ele tenta a URL que você passou. As versões redimensionadas são sempre JPEG, então um original PNG, GIF ou WebP é pedido como `.jpg` nesses tamanhos ([ADR 0003](../adr/0003-no-native-deps.md)). A resposta precisa ter um content type `image/*`.

Limites:

- Imagens: 30 MB.
- Vídeos: 200 MB (`fetchVideo`, só na Source Pinterest). Playlists HLS (`.m3u8`) são recusadas. O adapter prefere uma versão MP4 em 720p e desce `_720w`, `_540w`, `_360w` para MP4 fragmentado.
- Redirecionamentos em downloads de imagem e de vídeo são um erro.

Uma Ref é marcada como `lowRes` quando a maior imagem dela tem menos de 500 px de largura.

### Hosts com que o código fala

| Host | Para quê |
|---|---|
| `www.pinterest.com` | Chamadas de recurso (`/resource/<Name>Resource/get/`) |
| `pin.it` | Links curtos |
| `*.pinimg.com` por HTTPS | Download de imagens e vídeos. Qualquer outro host é recusado |
| Um host regional do Pinterest (`pinterest.fr`, `br.pinterest.com`, `pinterest.co.uk`…) | Só como destino de uma URL de pin ou de um salto de link curto |

### Refs

Campos que uma Ref do Pinterest pode ter: `key`, `id`, `pageUrl`, `title`, `description`, `altText`, `imageUrl`, `width`, `height`, `lowRes`, `dominantColor`, `video`, `sourceLink`, `sourceDomain`, `collection`, `author`, `saves`, `createdAt`. Sem um id numérico, a `key` é um prefixo SHA-1 de 16 caracteres da URL da imagem, e `id` e `pageUrl` não existem. O Pipeline preenche `palette` e `dhash` depois.

## Pinterest, com login

> **Status:** pronto (M5, #6). Veja [Login](./login.md).

Aponte `BOTTICELLI_PINTEREST_COOKIE_FILE` para um arquivo de cookie e o adapter envia a sessão em toda chamada de recurso do Pinterest. Isso libera pin ids reais no `search`, então `related` e `get` funcionam em resultados de busca e o `related` encadeia. Libera também o `visualSearch`. Boards privados não foram testados. O modo anônimo continua sendo o padrão.

O arquivo é lido na primeira chamada ao Pinterest e guardado depois de aceito. Se o arquivo está definido mas é recusado, toda chamada ao Pinterest falha com o motivo, e a chamada seguinte lê o arquivo de novo, então uma correção vale sem reiniciar. Se o Pinterest recusa a sessão (401 ou 403), `capabilities()` passa a informar `visualSearch: false` e o `visual_search` diz para criar o arquivo de novo. A chave do cache de busca inclui as capabilities, então resultados guardados sem login não são reaproveitados depois do login.

## Are.na

> **Status:** planejado (M6, #7). Esta seção descreve o design. Nada disso está em `src/` ainda.

Um cliente da API v3 do Are.na, construído em duas etapas:

1. **Sem token:** channels (a Capability `collection`) e `get`. `capabilities()` informa `search: false`, e `search` lança um `CapabilityError` que diz do que precisa. A ferramenta `search` já deixa de fora, por padrão, uma Source que informa `search: false`.
2. **Com token:** `search`, informado como `true` só quando a conta pode usá-lo. A issue #7 propõe `BOTTICELLI_ARENA_TOKEN` como variável de ambiente.

Os downloads serão limitados a hosts HTTPS da CDN do Are.na e a um limite de tamanho por arquivo.

O que a API permite, conferido em 2026-12-28 com requisições sem token e no [documento OpenAPI](https://api.are.na/v3/openapi.json) publicado:

- O conteúdo de um canal público e um bloco avulso respondem sem token. `/v3/search` responde 401.
- O documento OpenAPI marca `/v3/search` como exclusivo do Premium. Um token de conta gratuita não foi testado.
- Leituras por minuto, somando a API inteira: 30 sem token (contadas por endereço IP), 120 em uma conta gratuita, 300 no Premium. Passando do limite, a API responde 429.
- Canais e blocos seguem a própria visibilidade. O que não é público precisa do token de uma conta que possa vê-lo.
- A API não serve para scraping nem para coleta de dados em massa, e o download sistemático é proibido. O adapter lê uma página quando você pede e nunca percorre um canal inteiro por conta própria.

## Adicionar uma Source

Veja [Writing a Source](./writing-a-source.md) para o passo a passo, e [CONTRIBUTING.md](../../CONTRIBUTING.md#adding-a-source-adapter) para as regras de um pull request.

## Exemplo prático: ler as capabilities

```ts
import { createPinterestSource } from './src/sources/pinterest/index.js';

const pinterest = createPinterestSource();
console.log(pinterest.capabilities());
// Sem login: { search: true, related: true, collection: true, get: true, visualSearch: false }
// Com BOTTICELLI_PINTEREST_COOKIE_FILE definido: visualSearch é true

// A board, then a second page.
const first = await pinterest.collection!('awsmd_com/app-design', { limit: 12 });
console.log(first.collection.name, first.collection.count, first.refs.length);
const second = await pinterest.collection!('awsmd_com/app-design', { limit: 12, cursor: first.next });

// A short link resolves to a pin id, then the related feed.
const related = await pinterest.related!('https://pin.it/xxxxxxx', { limit: 10 });
```

O código chama `collection!` e `related!` porque os dois métodos são opcionais na interface `Source`. `pinterest.visualSearch` sempre existe no objeto, mas só funciona quando `capabilities().visualSearch` é `true`. Chamado sem login, ele lança um `CapabilityError`. Uma chamada com login recebe a ref de um pin e um crop opcional: `pinterest.visualSearch!('1128714725389331478', { limit: 12, crop: { x: 0, y: 0, w: 1, h: 0.5 } })`.

## Solução de problemas / FAQ

**`Not a cursor from this source`.** Você passou um cursor que não é do adapter do Pinterest, ou o alterou. Passe o `next` de volta sem mudar nada.

**`This cursor comes from an endpoint that Pinterest … does not use now`.** O endpoint mudou desde a primeira página, ou o cursor é de outra chamada (um cursor de `search` em `related`). Faça a chamada de novo sem `cursor`.

**`The short link … did not lead to a pin`.** O link `pin.it` está morto ou aponta para um board ou perfil. Use um link de pin.

**`Pinterest search failed on every known endpoint`.** Todos os Candidates daquela capability falharam. Se a mensagem traz um status HTTP como 403 ou 404 para todos, o Pinterest provavelmente mudou. Veja [Resiliência](./resilience.md).

**`Network error reaching …`.** Nenhuma troca de endpoint resolve isso, então nenhuma é tentada. Confira a sua conexão ou defina `BOTTICELLI_PROXY`.

**`<url> answered with text/html, not an image`.** A CDN mandou uma página de erro. Tente outro tamanho.

**Um board devolve menos Refs que o `count` dele.** O Pinterest conta pins que o feed nem sempre entrega (anúncios, pins removidos). O adapter tenta de novo um feed curto até 3 vezes antes de parar.
