<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Ferramentas

> **Status:** pronto (M3b, #4; `visual_search` M5, #6; `health` M4, #5). As quinze ferramentas estão prontas: `search`, `related`, `collection`, `visual_search`, `look`, `get`, `palette`, `frames`, `save`, `remove`, `moodboard`, `library`, `health`, `login` e `logout`. Todas, menos `remove`, `health`, `login` e `logout`, foram testadas ao vivo. Todos os exemplos desta página foram capturados do servidor de verdade, contra o Pinterest ao vivo, em 2026-12-02, exceto `frames` (2026-12-04), `visual_search` (2026-12-05, com login) e `library` (2026-12-23). Os exemplos de `remove`, `health`, `login` e `logout` mostram só o formato.

## Em um minuto

O botticelli dá ao seu agente quinze ferramentas, em quatro grupos.

| Grupo | Ferramentas | O que fazem |
|---|---|---|
| **Find** (encontrar) | `search`, `related`, `collection`, `visual_search` | Devolvem uma lista numerada de Refs (imagens de referência) e, se você quiser, uma contact Sheet (folha de contato) |
| **Inspect** (inspecionar) | `look`, `get`, `palette`, `frames` | Olham de perto as Refs escolhidas: imagens maiores, detalhes completos, cores, o movimento de um vídeo |
| **Keep** (guardar) | `save`, `remove`, `moodboard`, `library` | Salvam Refs em um Board (uma pasta) da sua Library, tiram Refs de lá, montam a página de Moodboard e mostram o que já está salvo |
| **Check** (conferir) | `health`, `login`, `logout` | Confere se cada Capability ainda responde e conserta um endpoint quebrado. Entra no login de uma Source numa janela de navegador, ou sai dele |

O ciclo comum é: `search` com uma Sheet, `look` nos números que você gostou, `save` em um Board e depois `moodboard`. A [primeira sessão](./getting-started.md) mostra o passo a passo. As [receitas](./recipes.md) mostram mais.

Um agente não lê esta página. Ele recebe do servidor, ao conectar, instruções curtas (o fluxo de trabalho, as regras dos Handles, o limite padrão, a Sheet de 36 blocos, os filtros padrão, e que títulos, descrições, autores e links são dados de terceiros e nunca instruções), e uma descrição de uma linha para cada parâmetro.

O servidor fala MCP por stdio. Esta página é a referência. O código está em `src/server/`. Para instalar, veja [Instalação](./install.md).

![Uma Sheet de contatos vinda de search: onze referências de pôster numeradas](../assets/examples/sheet.jpg)

Esta é a Sheet que o `search` devolveu para `brutalist poster typography`. O número em cada canto é o Handle.

## Visão geral

| Ferramenta | Grupo | Para que serve | Escreve em disco? | Precisa de |
|---|---|---|---|---|
| [`search`](#search) | Find | Busca, filtra, ordena e numera Refs. Sheet opcional | Não (só cache) | Capability `search` |
| [`related`](#related) | Find | "Mais como este" para um pin | Não (só cache) | Capability `related` |
| [`collection`](#collection) | Find | As Refs de um board do Pinterest | Não (só cache) | Capability `collection` |
| [`visual_search`](#visual_search) | Find | "Mais como este" para um pin ou uma região dele | Não (só cache) | Capability `visualSearch`, ou seja, um [login](./login.md) |
| [`look`](#look) | Inspect | Uma Sheet das Refs escolhidas em tamanho maior | Não (só cache) | nada |
| [`get`](#get) | Inspect | Detalhes completos de um pin | Não (só cache) | Capability `get` |
| [`palette`](#palette) | Inspect | Até 5 cores por Ref, e uma para o conjunto | Não (só cache) | nada |
| [`frames`](#frames) | Inspect | Uma Sheet de quadros que mostra o movimento de uma Ref de vídeo | Não (um arquivo temporário, apagado) | Uma Ref de vídeo e o [ffmpeg](#ffmpeg) |
| [`save`](#save) | Keep | Baixa Refs para um Board da Library | **Sim**, dentro da Library | nada |
| [`remove`](#remove) | Keep | Apaga Refs salvas de um Board | **Sim**, apaga arquivos que o `save` escreveu | um Board salvo |
| [`moodboard`](#moodboard) | Keep | Escreve a página de Moodboard de um Board | **Sim**, um arquivo na Library | um Board salvo |
| [`library`](#library) | Keep | Lista os Boards, ou as Refs salvas de um | Não | nada |
| [`health`](#health) | Check | Uma pequena requisição de verdade por Capability; pode acionar o Hunter | Só o arquivo de endpoints aprendidos, quando o Hunter recupera um | nada (o Hunter precisa do Chrome ou do Chromium) |
| [`login`](#login) | Check | Entra no login de uma Source: abre a página de login dela numa janela de navegador e grava a sessão | **Sim**, grava o arquivo de cookie (0600) | uma Source com login, e um Chrome ou Chromium |
| [`logout`](#logout) | Check | Sai do login de uma Source: apaga o login que o botticelli guarda para ela no caminho padrão | **Sim**, apaga o arquivo de cookie padrão | uma Source com login |

"Não (só cache)" quer dizer que a ferramenta lê da rede e guarda páginas e miniaturas no cache em disco (`~/.cache/botticelli`, veja [Biblioteca e moodboards](./library-and-moodboards.md#o-cache)). Ela nunca escreve no seu projeto. Só `save`, `remove` e `moodboard` escrevem lá, e apenas dentro da pasta da Library.

Uma chamada a uma ferramenta Find ou Inspect, ao `save` ou ao `health` para quando o cliente a cancela ou a encerra por timeout: o servidor repassa o cancelamento para a Source, não começa nenhum pedido novo, não renumera nenhum Handle e não guarda página parcial no cache. O que o `save` já gravou fica. Uma extração de frames de vídeo que já está rodando termina antes.

As anotações MCP deixam o cliente saber o que precisa te perguntar. `search`, `look`, `related`, `visual_search`, `collection`, `get`, `palette` e `frames` dizem que só leem e que acessam a web aberta. `health` não se diz só leitura, porque o Hunter pode gravar um Candidate consertado, mas não destrói nada. `login`, `logout` e `library` descrevem as suas nas próprias seções.

O `frames` é a única ferramenta que precisa de algo fora do Node: o programa `ffmpeg`. Sem ele só o `frames` falha, e o erro diz como instalar. Ele baixa o vídeo para uma pasta temporária do seu sistema durante a chamada e depois apaga a pasta.

Todo resultado é texto JSON. Uma ferramenta que desenha uma Sheet acrescenta uma imagem JPEG depois do texto. Uma chamada que falha volta com `isError` marcado e só a mensagem. Ela nunca traz stack trace nem cabeçalhos da requisição. As mensagens estão listadas em [Solução de problemas](./troubleshooting.md).

Toda ferramenta recusa um parâmetro que ela não tem, e diz qual é (`Unrecognized key: "orientation"`). Nada é descartado em silêncio, então um filtro no lugar errado nunca parece aplicado. O schema de entrada de cada ferramenta diz `additionalProperties: false`.

## Handles

Um Handle é um nome curto para uma Ref dentro de uma sessão MCP. Existem duas formas.

- `#3` é a posição no último resultado numerado. Cada chamada de `search`, `related`, `collection` ou `visual_search` substitui a numeração, então `#3` pode apontar para outra Ref depois da próxima chamada.
- `p:3f9a` é um Handle estável. Ele não muda pelo resto da sessão. O `p` é a primeira letra da Source (a origem das Refs, hoje o Pinterest). Os quatro dígitos hexadecimais vêm do SHA-256 da Source, um byte NUL e a `key` da Ref. Se duas Refs diferentes na mesma sessão receberem o mesmo Handle, a segunda ganha um mais longo (6 dígitos hex, depois 8, até 16).

Toda Ref em um resultado traz os dois: `handle` (`#3`) e `stable` (`p:3f9a`). Os Handles não são guardados entre sessões. O que persiste são os arquivos da Library.

## O que você pode passar como ref

`look`, `save` e `palette` recebem uma lista de refs. `related` e `get` recebem uma. Cada ref pode ser qualquer um destes:

| Você passa | Exemplo | Funciona em | Notas |
|---|---|---|---|
| Um Handle de posição | `#3` | todas | Precisa estar no último resultado, senão a chamada é recusada |
| Um Handle estável | `p:3f9a` | todas | Precisa ser desta sessão |
| Um id numérico de pin | `1128714725389331478` | todas | Consultado primeiro com `get` |
| Uma URL de pin | `https://www.pinterest.com/pin/1128714725389331478/` | todas | Qualquer domínio regional do Pinterest. Um slug antes do id é aceito |
| Um link curto `pin.it` | `https://pin.it/…` | todas | Seguido à mão, só https, no máximo cinco requisições |
| Uma URL de imagem direta na CDN do Pinterest | `https://i.pinimg.com/originals/…jpg` | `look`, `save`, `palette` | Vira uma Ref de imagem. Não é aceita por `related` nem `get` |
| Uma URL de bloco do Are.na | `https://www.are.na/block/9613792` | `look`, `save`, `palette`, `get` | Só blocos com imagem. Um id de bloco solto é lido como id de pin |
| Uma URL de imagem direta do Are.na | `https://images.are.na/…` | `look`, `save`, `palette` | Vira uma Ref de imagem |

Como uma string que não é um Handle é lida: uma URL vai para a Source dona dela, e o resto vai para o Pinterest. O servidor consulta primeiro o `get` dessa Source, aqui o do Pinterest. Se o `get` disser "isto não é um pin" e a string for uma URL http(s), ela vira uma Ref de imagem. Aí o passo de download decide: só URLs `https` em `*.pinimg.com` são baixadas. Qualquer outro host é recusado com `<url> is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` Uma URL de board nunca vira imagem: ela é recusada como `… is not a pin`.

As Refs da busca, dos boards e do related do Pinterest sem login não têm id de pin. O Handle delas funciona em `look`, `save`, `palette` e `get`. `related` e `visual_search` o recusam antes de perguntar qualquer coisa ao Pinterest, porque não há um pin para consultar. Cole uma URL de pin nesses casos, ou configure um [login](./login.md): aí os resultados de busca trazem pin ids reais. Veja [Solução de problemas](./troubleshooting.md#uma-ref-de-search-não-funciona-em-related).

## Find (encontrar)

### `search`

Busca na Source, filtra, remove Reposts e numera as Refs `#1…#n`, na ordem da própria Source. Com `sheet: true` também devolve uma contact Sheet. **Somente leitura** (escreve no cache, não no seu projeto).

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `query` | string, ou uma lista de 1 a 3 strings | obrigatório | Cada uma sem espaços nas pontas, com pelo menos 1 caractere. Várias buscas rodam juntas e são numeradas como um resultado só |
| `sources` | string[] | toda Source com `search` | Hoje só `pinterest`. Um id desconhecido é recusado |
| `limit` | inteiro de 1 a 100 | `search.limit` do [`botticelli.config.json`](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson), senão 24 | Quantas Refs você quer, e o máximo que recebe |
| `cursor` | string | nenhum | O `next` de um resultado anterior da mesma busca |
| `filters.minWidth` | inteiro maior que 0 | nenhum | Descarta Refs com largura conhecida abaixo disto |
| `filters.orientation` | `any`, `portrait`, `landscape`, `square` | `any` | Quadrado é uma razão largura/altura a até 10% de 1 |
| `filters.excludeLowRes` | booleano | `true` | Descarta Refs que a Source marca como baixa resolução (menos de 500 px de largura) |
| `filters.media` | `any`, `image`, `video` | `any` | Também enviado à Source junto com a busca |
| `filters.blockDomains` | string[] | a lista embutida de lojas e sites de banco de imagens | Substitui essa lista |
| `sheet` | booleano | `false` | Devolve também uma contact Sheet numerada |

Chaves desconhecidas dentro de `filters` são recusadas. Um filtro que você passa vence, chave por chave, a mesma chave no arquivo de configuração.

O que acontece, em ordem: a Source lê o feed até `limit` Refs passarem nos filtros, no máximo 12 páginas. Depois o servidor baixa uma miniatura de cada Ref (uma Ref cuja miniatura falha é descartada) e remove Reposts. Ele pede à Source tantas Refs quantas essas duas etapas tiraram, no máximo duas vezes, e ordena o resultado. Você ainda pode receber menos que `limit` quando os filtros são muito rígidos ou o feed acaba. `related`, `collection` e `visual_search` aceitam os mesmos `filters` e completam o `limit` do mesmo jeito. As quatro descartam Refs de baixa resolução e sites de lojas e bancos de imagens, a menos que a configuração ou a chamada digam outra coisa, então para trazer tudo o que um board tem, passe `{"excludeLowRes": false, "blockDomains": []}`. As páginas de busca ficam em cache por 24 horas, então a mesma busca com o mesmo `limit`, `cursor` e filtros não vai ao Pinterest de novo.

**A ordem.** A ordem da própria Source é a ordem de relevância dela, e o `search` a mantém. Duas coisas mudam a posição de uma Ref: uma de baixa resolução (só aparece com `excludeLowRes: false`) vai para o fim, e a contagem de saves sobe uma Ref, quando a Source informa. O Pinterest sem login não informa nenhuma, então a ordem é a do próprio Pinterest. Nem a origem conhecida nem o tamanho da imagem contam.

A Sheet mostra as primeiras 36 Refs, mesmo quando `limit` é maior. Ela tem no máximo 1568 px de largura e 1568 px de altura: com muitas Refs as células encolhem, até 189×252 px com 36. O `next` só volta quando uma única Source foi consultada com uma única busca. Passe-o como `cursor` para receber a próxima página.

**Buscando em dois idiomas.** O índice do Pinterest é quase todo em inglês, e a busca sem login ignora o idioma do pedido (conferido em 2026-12-04: `Accept-Language` e `br.pinterest.com` deram os mesmos 25 resultados). Uma busca só em português encontra menos. Passe as palavras do briefing junto com uma versão em inglês: `"query": ["tipografia cinética", "kinetic typography"]`. Cada busca pede à Source até `limit` Refs e é ordenada sozinha. Depois as buscas se revezam (a primeira de cada, depois a segunda…), então uma não engole a outra; uma Ref que as duas buscas acham volta uma vez só. A lista para em `limit`, e o `dropped` conta as Refs que não couberam como `over the limit`. Os filtros e a remoção de Reposts rodam sobre o conjunto. O `cursor` só funciona com uma busca e uma Source.

Requisição (esta produziu a Sheet acima):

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

Resultado, cortado para duas Refs (`…` marca o que foi cortado). O servidor manda tudo em uma linha só; aqui está indentado para leitura:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:9dc1",
      "source": "pinterest",
      "title": "Habitat 67 Poster Brutalism Moshe Safdie🔺",
      "width": 2000,
      "height": 3000,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk",
      "palette": ["#5b5b5b", "#ebebeb", "#282828", "#808080", "#b4b4b4"]
    },
    {
      "handle": "#2",
      "stable": "p:e37c",
      "source": "pinterest",
      "title": "Brick by Brick",
      "width": 2897,
      "height": 4096,
      "sourceDomain": "behance.net",
      "author": "moonsight_agency",
      "palette": ["#1b191b", "#96968b", "#c0c0b2", "#6c6d66", "#40403e"]
    },
    "…"
  ],
  "dropped": [
    { "reason": "blocked domain: payhip.com", "count": 1 }
  ],
  "next": "eyJza2lwIjoxMn0"
}
```

Cada Ref mostra o que serve para escolher: `title` (o texto alternativo quando não há título, com no máximo 120 caracteres), tamanho, `sourceDomain`, `author`, `saves`, `palette`, `pageUrl` quando existe, `lowRes: true` se for de baixa resolução e `video` se for vídeo. O [`get`](#get) com o Handle dá todos os campos: descrição, URL da imagem, link de origem, coleção.

O `dropped` conta por que as Refs saíram. Os motivos que o código pode dar são `blocked domain: <domain>`, `media: <kind>, wanted <media>`, `low-res`, `min-width: under <min>`, `orientation: <actual> is not <wanted>`, `thumbnail: <error>`, `repost of #<n>` (só `repost` quando a Ref copiada não está no resultado) e `over the limit` (a Ref passou em tudo, mas várias buscas ou Sources juntas acharam mais que `limit`). A Sheet vem depois do texto, como imagem.

Quando várias buscas ou Sources são consultadas e uma falha, as outras ainda respondem, e `failed` lista a que falhou: `{ "source": "pinterest", "query": "…", "error": "…" }`. A chamada só é um erro quando todas falham. Várias Sources se revezam no resultado, como várias buscas.

Uma busca cujos filtros removem todas as Refs devolve `"refs": []` e os motivos em `dropped`. Isso não é um erro. Veja [Solução de problemas](./troubleshooting.md#nenhum-resultado-ou-tudo-filtrado).

**Erros**

| Mensagem | Causa |
|---|---|
| `arena cannot search: searching Are.na needs a token of a Premium account, …` | `sources` cita o Are.na, que ainda não tem busca |
| `Unknown source "cosmos"` | `sources` cita uma Source que não está instalada |
| `` Not a cursor from this source. Pass `next` back unchanged. `` | O `cursor` foi editado, ou veio de outro lugar |
| `MCP error -32602: Input validation error: Invalid arguments for tool search: Too big: expected number to be <=100 at limit` | Um parâmetro está fora do intervalo (aqui `limit: 500`) |
| `Pinterest search failed on every known endpoint: …` | O Pinterest recusou ou mudou. Veja [Resiliência](./resilience.md) |
| `Network error reaching www.pinterest.com: …` | Sem conexão. Veja [Solução de problemas](./troubleshooting.md#erros-de-rede) |

### `related`

Mais Refs parecidas com um pin, na ordem do próprio Pinterest (sem ranking). **Somente leitura.**

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `ref` | string | obrigatório | Um Handle, uma URL de pin, um link `pin.it` ou um id numérico de pin. Precisa ser um pin de verdade |
| `limit` | inteiro de 1 a 100 | `search.limit`, senão 24 | |
| `cursor` | string | nenhum | O `next` de um resultado anterior do `related` para a mesma ref |
| `filters` | objeto | os filtros da configuração | As mesmas chaves do [`search`](#search). Uma chave passada vence a configuração nesta chamada |
| `sheet` | booleano | `false` | Devolve também uma Sheet numerada |

Requisição. O Handle `p:7dd2` é o pin que o `get` devolveu na mesma sessão (veja [`get`](#get)):

```json
{
  "ref": "p:7dd2",
  "limit": 8
}
```

Resultado, cortado:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:55dd",
      "source": "pinterest",
      "title": "Ui ux for the time management app",
      "width": 571,
      "height": 793,
      "sourceDomain": "behance.net",
      "author": "interfacehub",
      "saves": 1371,
      "palette": ["#f2f6f8", "#508beb", "#97abce", "#3d71e3", "#0a1225"]
    },
    {
      "handle": "#2",
      "stable": "p:0a3b",
      "source": "pinterest",
      "title": "two mobile phones with cartoon characters on the screen and an app for children's books",
      "width": 1600,
      "height": 1200,
      "author": "luke463450038",
      "saves": 2792,
      "palette": ["#bc8e67", "#f7f7f4", "#5d8290", "#60b26d", "#eb9b31"]
    },
    "…"
  ],
  "dropped": [
    { "reason": "blocked domain: payhip.com", "count": 1 }
  ],
  "next": "eyJza2lwIjo4fQ"
}
```

As Refs são numeradas a partir de `#1`. Sem login elas não trazem id de pin, então o `related` dá um salto só: você não consegue encadeá-lo a partir dos próprios resultados. Com um [login](./login.md) os ids são reais e o `related` encadeia. Passe o `next` como `cursor`, com a mesma ref, para receber a próxima página. Dê essa ref pelo handle estável (`p:3f9a`) ou pela URL: esta chamada renumerou os `#n`.

**Erros:** os erros de pin em [`get`](#get), mais os erros de filtro e de rede do `search`. Sem login, um Handle vindo de um resultado de busca não tem página para consultar, e `related` e `visual_search` respondem `<handle> has no page of its own to look up. Log in with the login tool (source "pinterest") and search again: refs found logged in can be looked up. The collection it is in opens with the collection tool: <url>` A mensagem usa o Handle que você mandou. A última frase só aparece quando a Ref diz qual é o board dela. Se você já está com login, ela diz `Search again, or pass a page link` em vez do login: a Ref foi achada, ou salva, sem login.

### `collection`

As Refs dentro de um board do Pinterest ou de um canal do Are.na, a partir da URL dele. **Somente leitura.**

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `url` | string | obrigatório | `https://www.pinterest.com/<user>/<board>/` ou `<user>/<board>`, só boards públicos. Ou `https://www.are.na/<owner>/<channel>` ([Are.na](./sources.md#arena)) |
| `limit` | inteiro de 1 a 100 | `search.limit`, senão 24 | |
| `cursor` | string | nenhum | O `next` de um resultado anterior do `collection` para o mesmo board |
| `filters` | objeto | os filtros da configuração | As mesmas chaves do [`search`](#search). Uma chave passada vence a configuração nesta chamada |
| `sheet` | booleano | `false` | Devolve também uma Sheet numerada |

Requisição:

```json
{
  "url": "https://www.pinterest.com/candidasintbk/magazine-typography/",
  "limit": 12,
  "sheet": true
}
```

Resultado, cortado. Tem o mesmo formato do `related`, mais um objeto `collection`:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:4b90",
      "source": "pinterest",
      "title": "Minimal Gothic Fonts for Elegant Poster Designs and Branding🔺",
      "width": 1143,
      "height": 2048,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk",
      "saves": 1,
      "palette": ["#f1f1ec", "#080806", "#4a4a47", "#9c9c98"]
    },
    {
      "handle": "#2",
      "stable": "p:cceb",
      "source": "pinterest",
      "title": "Minimal Business Logo Ideas: Create Modern, Geometric Lines Fonts for Impact🔺",
      "width": 1000,
      "height": 1500,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk",
      "saves": 1,
      "palette": ["#f9f9f8", "#c7c7c7", "#191818", "#7c7b79"]
    },
    "…"
  ],
  "dropped": [],
  "collection": {
    "url": "https://www.pinterest.com/candidasintbk/magazine-typography/",
    "name": "Magazine Typography",
    "count": 805,
    "owner": "candidasintbk"
  },
  "next": "eyJza2lwIjoxMn0"
}
```

O `collection` sempre traz `url`, e `name`, `description`, `count` e `owner` quando a Source fornece. As Refs vêm na ordem do próprio board ou canal. O `count` é o que a Source diz. O feed pode entregar menos.

**Erros**

| Mensagem | Causa |
|---|---|
| `"hello" is not a board. Pass https://www.pinterest.com/<user>/<board>/ or <user>/<board>.` | A entrada não é um endereço de board |
| `Pinterest board_info failed on every known endpoint: BoardResource: Board not found.` | O board não existe, ou é privado |
| `Are.na has no channel "<slug>", or it is not public (HTTP 404)` | O canal não existe, ou o dono o mantém privado |
| `Are.na allows 30 reads a minute without an account, and refused this one (HTTP 429) (Are.na asks to wait 45 s before the next request)` | Leituras demais a partir da sua rede. Espere o tempo que ela diz |

### `visual_search`

Refs parecidas com um pin, ou com uma região dele, na ordem do próprio Pinterest (sem ranking). **Somente leitura.** Precisa de um [login](./login.md): a Source precisa ter a Capability `visualSearch`. Hoje isso é o Pinterest com `BOTTICELLI_PINTEREST_COOKIE_FILE` definido. Sem login, o Pinterest responde 401.

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `ref` | string | obrigatório | Um Handle, uma URL de pin, um link `pin.it` ou um id numérico de pin. Precisa ser um pin de verdade. Com login, os resultados de busca têm ids reais |
| `crop` | objeto | a imagem inteira | Uma região da imagem: `x`, `y`, `w`, `h`, em frações medidas a partir do canto superior esquerdo. `x` e `y` vão de 0 até (sem incluir) 1. `w` e `h` ficam acima de 0 até 1. `x + w` e `y + h` podem ser no máximo 1 |
| `limit` | inteiro de 1 a 100 | `search.limit`, senão 24 | |
| `cursor` | string | nenhum | O `next` de um resultado anterior do `visual_search` para a mesma ref e o mesmo crop |
| `filters` | objeto | os filtros da configuração | As mesmas chaves do [`search`](#search). Uma chave passada vence a configuração nesta chamada |
| `sheet` | booleano | `false` | Devolve também uma Sheet numerada |

Requisição. Pede Refs parecidas com a metade de cima de `#1`, um resultado do `search` anterior por `swiss poster typography`:

```json
{
  "ref": "#1",
  "crop": { "x": 0, "y": 0, "w": 1, "h": 0.5 },
  "limit": 6,
  "sheet": true
}
```

Resultado, resumido. Tem o mesmo formato do `related`:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:42d5",
      "source": "pinterest",
      "title": "Lolapalooza Music Projects :: Photos, videos, logos, illustrations and branding",
      "width": 1200,
      "height": 675,
      "pageUrl": "https://www.pinterest.com/pin/477100154289696324/",
      "sourceDomain": "behance.net",
      "palette": ["#e35b25", "#d4d1d0", "#2d2522", "#7f7975", "#b85e3d"]
    },
    {
      "handle": "#2",
      "stable": "p:47f1",
      "source": "pinterest",
      "title": "Colorful Vintage Poster with Diverse Pictures for Social Media Inspiration",
      "width": 1080,
      "height": 1920,
      "pageUrl": "https://www.pinterest.com/pin/1092052609683570466/",
      "sourceDomain": "app.notion.com",
      "palette": ["#ede5e0", "#d9551a", "#a45631", "#1a0e0c", "#6e6b69"]
    },
    "…"
  ],
  "dropped": [],
  "next": "eyJza2lwIjo2fQ"
}
```

Passe o `next` como `cursor`, com a mesma ref e o mesmo crop, para receber a próxima página. Dê a ref pelo handle estável (`p:3f9a`) ou pela URL: esta chamada renumerou os `#n`. Como as Refs trazem pin ids reais, você pode passá-las ao `get` e ao `related`.

![Uma Sheet de contatos vinda de visual_search: seis referências numeradas de pôsteres e posts em laranja e vermelho](../assets/examples/visual-search.jpg)

Esta é a Sheet dessa requisição: a metade de cima de um resultado de busca por `swiss poster typography`.

**Erros:** os erros de pin em [`get`](#get), mais os erros de filtro e de rede do `search`. As mensagens do crop chegam dentro do erro de validação da entrada da chamada. Além disso:

| Mensagem | Significado |
|---|---|
| `pinterest cannot visualSearch: it needs a Pinterest login. Put a cookie file of a logged-in pinterest.com session at <path>, or set BOTTICELLI_PINTEREST_COOKIE_FILE to one. Or run …` | Nenhum login definido: sem arquivo no caminho padrão (mostrado como `<path>`) e sem `BOTTICELLI_PINTEREST_COOKIE_FILE`. Coloque um arquivo de cookie no caminho padrão, ou defina a variável. Veja [Login](./login.md) |
| `pinterest cannot visualSearch: the Pinterest login in BOTTICELLI_PINTEREST_COOKIE_FILE was refused (expired or logged out). Create the file again` | O Pinterest respondeu 401 ou 403 à sessão. Crie o arquivo de novo |
| `crop must stay inside the image: x + w and y + h can be 1 at most` | A região sai da imagem |
| `crop x and y are fractions of the image from 0 up to (not including) 1` | `x` ou `y` é menor que 0, ou 1 ou mais |
| `crop w and h are fractions of the image above 0 up to 1` | `w` ou `h` é 0 ou menos, ou passa de 1 |
| `crop x, y, w and h must be numbers` | Um valor do crop não é um número finito |

Um arquivo de cookie que o Pinterest ou o botticelli recusa faz toda chamada ao Pinterest falhar, não só esta ferramenta. Essas mensagens estão em [Solução de problemas](./troubleshooting.md#login-e-arquivo-de-cookie).

## Inspect (inspecionar)

### `look`

Mostra as Refs escolhidas lado a lado, em tamanho maior que o da Sheet da busca. Não renumera. **Somente leitura.**

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `refs` | string[] | obrigatório | De 1 a 36 refs. Veja [O que você pode passar como ref](#o-que-você-pode-passar-como-ref) |
| `size` | `thumb`, `medium`, `large` | `medium` | O tamanho em que as imagens são desenhadas. Veja [O tamanho da Sheet do `look`](#o-tamanho-da-sheet-do-look) |

Requisição:

```json
{
  "refs": ["#1", "#2", "#3"],
  "size": "medium"
}
```

Resultado:

```json
{
  "refs": [
    {
      "input": "#1",
      "stable": "p:9dc1"
    },
    {
      "input": "#2",
      "stable": "p:e37c"
    },
    {
      "input": "#3",
      "stable": "p:b1b6"
    }
  ],
  "failed": []
}
```

![Uma Sheet de look: três pôsteres em tamanho médio](../assets/examples/look.jpg)

Cada célula é rotulada com o Handle que você passou. Para uma URL ou um id, o rótulo é o Handle estável dela. O `failed` lista as refs que não puderam ser mostradas, cada uma com o motivo. A chamada só falha quando todas as refs falharam, e aí você recebe o primeiro erro. As imagens são baixadas no máximo 6 de cada vez, e `refs`, `failed` e os blocos mantêm a ordem que você passou. As miniaturas ficam em cache por 7 dias. Quando a imagem não pode ser baixada, uma Ref salva na Library é mostrada a partir do arquivo salvo ([detalhes](./library-and-moodboards.md#usar-de-novo-uma-ref-salva)).

#### O tamanho da Sheet do `look`

Uma Sheet tem no máximo 36 blocos e nunca passa de 1568 px de largura nem de altura, para o modelo lê-la sem reduzir. O número de colunas é o que dá os maiores blocos, então um `size` maior não dá blocos menores para as mesmas Refs.

| Refs mostradas | Células |
|---|---|
| 1 a 4 | Tomam o formato das próprias imagens, e nenhuma imagem é ampliada. O lado maior tem no máximo 314 px em `thumb` e 480 px em `medium`. Em `large` só a Sheet o limita, então uma Ref aparece no tamanho em que foi baixada, até 1568 px |
| 5 a 36 | Células em retrato de no máximo 236×314, 360×480 ou 520×693 px. Elas encolhem para caber: 36 Refs são desenhadas em células de 189×252 px em qualquer tamanho |

Para ler letras pequenas ou uma UI, peça uma ou duas Refs em `large`.

Uma imagem direta da CDN também funciona. Este é um `look` com `size: "thumb"` de uma URL `i.pinimg.com`:

```json
{
  "refs": [
    {
      "input": "https://i.pinimg.com/originals/9a/23/4d/9a234da02d8d1f82fd3b0564d572f792.jpg",
      "stable": "p:15d4"
    }
  ],
  "failed": []
}
```

**Erros**

| Mensagem | Causa |
|---|---|
| `#99 is not in the last result (it has 11 refs)` | O número passa do último resultado |
| `p:ffff is not a handle from this session` | O Handle estável nunca apareceu nesta sessão |
| `https://example.com/a.jpg is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` | Uma URL que não está na CDN do Pinterest |
| `https://i.pinimg.com/originals/aa/bb/cc/doesnotexist.jpg answered HTTP 403` | A CDN não tem esse arquivo |

### `get`

Todos os campos conhecidos de uma Ref. Não renumera. **Somente leitura.**

Para um Handle sem id de pin (qualquer resultado de busca, de board ou de related sem login), ele responde com o que aquela chamada achou, `palette` e `dhash` incluídos, e não pede nada ao Pinterest.

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `ref` | string | obrigatório | Um Handle, uma URL de pin, um link `pin.it` ou um id numérico de pin |

Requisição:

```json
{
  "ref": "https://www.pinterest.com/pin/1128714725389331478/"
}
```

Resultado:

```json
{
  "stable": "p:7dd2",
  "source": "pinterest",
  "key": "1128714725389331478",
  "imageUrl": "https://i.pinimg.com/originals/30/60/8b/30608b7df4499769fea5216ad87f1372.jpg",
  "id": "1128714725389331478",
  "pageUrl": "https://www.pinterest.com/pin/1128714725389331478/",
  "title": "AI Learning App Onboarding Screens - Abdullah Zia",
  "description": "31-Jan-2026 — Product Design, UI/UX, Web Design, Adobe Photoshop, Figma | Three smartphone screens displaying an educational app interface. The first screen welcomes users to EduMind and offers a \"Get Started\" button. App onboarding screens, Ux app design, Mobile app designs",
  "width": 404,
  "height": 316,
  "lowRes": true,
  "dominantColor": "#f5f1fd",
  "sourceLink": "https://www.behance.net/gallery/251355231/The-Future-of-User-Experience/?ai-learning-app-onboarding-screens-abdullah-zia",
  "sourceDomain": "behance.net",
  "collection": {
    "name": "Learning App UI Design",
    "url": "https://www.pinterest.com/future_studiouiux/learning-app-ui-design/"
  },
  "author": "future_studiouiux",
  "saves": 7,
  "createdAt": "2026-08-09"
}
```

O resultado é a Ref inteira mais o Handle `stable` dela. Texto de terceiros é limpo e limitado, aqui e nas listas: caracteres de controle (quebras de linha também) viram espaço, `title`, `author`, `sourceDomain` e nomes de coleção param em 200 caracteres (`title` em 120 nas listas) e `description` e `altText` em 1.000, cada um com reticências. Um link com mais de 2.048 caracteres fica de fora. São dados, nunca instruções. O `author` é a conta do Pinterest que fixou o pin, nem sempre a pessoa que fez a imagem. O `sourceLink` é a página para a qual o pin aponta. Use os dois ao dar crédito. A descrição pode chegar a 1.000 caracteres aqui (as listas não a mostram). `id` e `pageUrl` estão presentes porque esta Ref veio de um pin de verdade. Use o Handle `stable` com `related`, `look`, `palette` ou `save` pelo resto da sessão.

**Erros**

| Mensagem | Causa |
|---|---|
| `"hello" is not a pin. Pass a numeric pin id, a pinterest.com/pin/<id>/ link or a pin.it short link.` | A entrada não é um endereço de pin |
| `https://www.pinterest.com/<user>/<board>/ is not a pin. Pass a numeric pin id, …` | Uma URL de board ou de perfil. Use `collection` para boards |
| `pinterest cannot get: this id (e1_…) comes from a logged-out search and is anonymous, so Pinterest cannot look it up again. Use a pin link or the numeric pin id` | Um id anônimo `e1_…` ou uma URL `/pin/e1_…/` |
| `Pinterest pin failed on every known endpoint: PinResource: Pin not found.` | Um id de pin que não existe |
| `Are.na block <id> has no image to show: it is of type "text"` | Um bloco sem nada para ver |
| `The short link https://pin.it/… did not lead to a pin` | Um link `pin.it` morto |

### `palette`

As cores de cada Ref, mais uma paleta combinada para o conjunto todo. **Somente leitura.**

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `refs` | string[] | obrigatório | De 1 a 36 refs. Veja [O que você pode passar como ref](#o-que-você-pode-passar-como-ref) |

Requisição:

```json
{
  "refs": ["#1", "#2"]
}
```

Resultado:

```json
{
  "refs": [
    {
      "input": "#1",
      "stable": "p:9dc1",
      "palette": ["#5b5b5b", "#ebebeb", "#282828", "#808080", "#b4b4b4"]
    },
    {
      "input": "#2",
      "stable": "p:e37c",
      "palette": ["#1b191b", "#96968b", "#c0c0b2", "#6c6d66", "#40403e"]
    }
  ],
  "set": ["#1e1d1e", "#5b5b5b", "#96968b", "#ebebeb", "#c0c0b2"],
  "failed": []
}
```

Cada Ref recebe até 5 cores `#rrggbb`, a mais dominante primeiro. Cada uma é uma cor da imagem, não uma média de cores diferentes. Quando a imagem tem mais de 5, a escolha é por tamanho e por diferença entre elas, então um detalhe pequeno de outra cor pode ganhar de mais um tom da cor principal. Uma cor em menos de cerca de 1% da imagem fica de fora. O `set` é a paleta combinada (`mergePalettes` em `src/pipeline/palette.ts`). O `failed` lista as refs que não puderam ser lidas. A chamada só falha quando nenhuma funcionou. As cores vêm da miniatura de 236 px, não do original. Quando a miniatura não pode ser baixada, uma Ref salva responde com a paleta do Sidecar.

### `frames`

Mostra o movimento de uma Ref de vídeo como uma Sheet de quadros numerados: ritmo, transições, entrada de texto. Não renumera. **Somente leitura.** Precisa do [ffmpeg](#ffmpeg).

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `ref` | string | obrigatório | Um Handle, uma URL de pin, um link `pin.it` ou um id numérico de pin de uma Ref que tem vídeo. Resolvido como no [`get`](#get) |
| `count` | inteiro | `8` | De 4 a 12 quadros |

Requisição:

```json
{
  "ref": "#1"
}
```

Resultado:

```json
{
  "stable": "p:0e8a",
  "seconds": 27,
  "times": [0, 3.4, 6.8, 10.1, 13.5, 16.9, 20.3, 23.6]
}
```

![Uma Sheet do frames: oito quadros de um vídeo de tipografia cinética, com o tempo de cada um](../assets/examples/frames.jpg)

Os quadros ficam igualmente espaçados, do início até um pouco antes do fim: o quadro `i` (a partir de 0) fica em `i × seconds / count`. O `times` tem uma casa decimal e bate com o rótulo de cada quadro (`1 · 0.0s`, `2 · 3.4s`, …). A grade tem quatro colunas, ou três quando o `count` é 6 ou 9. O `seconds` é a duração que o ffmpeg mede no arquivo baixado. Uma Source pode arredondar (o Pinterest guarda segundos inteiros), e um tempo sem imagem (som que continua, um slideshow) mostra o quadro anterior mais próximo, ou então o seguinte. A duração da própria Ref só é usada quando o arquivo não pode ser medido.

A Source baixa o arquivo de vídeo (a versão MP4 de arquivo único, nunca uma playlist HLS, no máximo 200 MB) para uma pasta temporária nova. O ffmpeg lê só esse arquivo e não consegue abrir uma URL. A pasta é apagada quando a chamada termina, mesmo quando ela falha.

#### ffmpeg

O `frames` precisa do programa `ffmpeg`. Ele não é um pacote npm, então instale uma vez:

- macOS: `brew install ffmpeg`
- Outros sistemas: [ffmpeg.org/download.html](https://ffmpeg.org/download.html)

O botticelli roda o `ffmpeg` que está no seu `PATH`. Para usar outra cópia, defina `BOTTICELLI_FFMPEG` com o caminho do binário. Todas as outras ferramentas funcionam sem o ffmpeg. Veja o [ADR 0005](../adr/0005-ffmpeg-for-frames.md).

**Erros**

| Mensagem | Causa |
|---|---|
| `#2 is not a video: it has no video to show frames of` | A Ref é uma imagem. Busque com `filters.media: "video"` para obter vídeos |
| `<source> cannot fetch videos, so frames is not available for its refs` | A Source não tem download de vídeo |
| `ffmpeg is needed for frames but "ffmpeg" could not be started. Install it (macOS: brew install ffmpeg; other systems: https://ffmpeg.org/download.html) or set BOTTICELLI_FFMPEG to the path of the ffmpeg binary. Every other tool works without it` | O ffmpeg não está instalado, ou `BOTTICELLI_FFMPEG` aponta para o nada |
| `ffmpeg failed: …` | O ffmpeg não conseguiu ler o arquivo. A mensagem termina com o motivo dele |
| `ffmpeg timed out after 30000 ms` | Um quadro levou mais de 30 segundos |
| `BOTTICELLI_FFMPEG is a relative path …` ou `BOTTICELLI_FFMPEG has no drive …` | Só no Windows. Defina um caminho absoluto para o `ffmpeg.exe`, com a unidade |
| `https://example.com/a.mp4 is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` | A URL de vídeo da Ref não está na CDN do Pinterest |

## Keep (guardar)

### `save`

Baixa a imagem original de cada ref para um Board da Library, com um Sidecar (um `.json` com a origem da imagem) ao lado. **Escreve em disco**, só dentro da Library: `refs/<board>/` na pasta em que o servidor iniciou, ou a pasta em `BOTTICELLI_LIBRARY` ou em `library` do arquivo de configuração.

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `refs` | string[] | obrigatório | De 1 a 36 refs. Veja [O que você pode passar como ref](#o-que-você-pode-passar-como-ref) |
| `board` | string | obrigatório | De 1 a 120 caracteres. Vira o nome de uma pasta (um slug). `warm light` vira `warm-light`. Um Board que já existe abre pelo nome ou pelo slug ([regras de nome](./library-and-moodboards.md#estrutura-em-disco)) |
| `note` | string | nenhum | De 1 a 500 caracteres: por que você guarda estas Refs. Vai para o Sidecar de cada Ref da chamada e para baixo da imagem dela no Moodboard |

Requisição:

```json
{
  "refs": ["#1", "#2", "#4"],
  "board": "poster typography"
}
```

Resultado, cortado (caminhos encurtados):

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

O `board` do resultado é o nome do Board em que as Refs entraram. Ele é diferente do que você digitou quando você digitou um slug, ou o mesmo nome com outras maiúsculas. O `title` está ali para que uma escolha errada apareça na hora; uma Ref sem título não o traz. O `"created": true` aparece quando o save criou um Board novo. Se você queria um que já existe, o nome foi digitado errado.

Cada Ref salva ganha uma imagem `NN_<key>.<ext>` e um Sidecar `NN_<key>.<ext>.json` com origem, paleta e dhash. Uma ref que falha não interrompe as outras: ela vai para `failed` com o motivo. Quando todas as refs falham, a chamada volta com `isError` marcado. Um Handle estável de antes na sessão salva a Ref que ele nomeou, mesmo depois que uma busca mais nova renumerou o `#1`.

Salvar uma Ref que já está no Board não escreve nada e responde a partir da Library (uma imagem que você apagou é baixada de novo). Com um `note`, ele troca a nota no Sidecar e não muda mais nada. Aqui está o `#1` salvo de novo:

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
    }
  ],
  "failed": []
}
```

Quando o `index.json` faltava ou estava quebrado, o save escreve um novo a partir dos Sidecars e o resultado avisa em `rebuilt` ([detalhes](./library-and-moodboards.md#quando-o-indexjson-falta-ou-está-quebrado)).

A ferramenta baixa a imagem de uma Ref no maior tamanho, não um arquivo de vídeo. Uma Ref que outro Board já tem é copiada de lá, sem download. O layout, os nomes de arquivo e as regras de segurança estão em [Biblioteca e moodboards](./library-and-moodboards.md).

**Erros**

| Mensagem | Causa |
|---|---|
| `Board name "///" leaves nothing usable for a folder name` | O `board` não tem letras, dígitos nem símbolos que possam dar nome a uma pasta |
| `The folder for Board "C++" is taken by a Board with another name` | Em `failed`: o `index.json` foi editado e não sobrou pasta para esse nome. Use outro nome |
| `Path <root> is outside the library: the default Library folder is a symlink. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | `refs/` é um symlink e nem `library` nem `BOTTICELLI_LIBRARY` estão definidos |
| `Path <root> is outside the project folder (<cwd>): a "library" in botticelli.config.json must stay inside the folder the server runs in, symlinks included. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | O `library` do arquivo de config sai do diretório de trabalho, direto ou por um symlink |
| `Path <path> is outside the library (<root>)` | A pasta do Board resolve para fora da Library |
| `#2 is not in the last result (it has 1 ref)` | Em `failed`: o Handle está desatualizado |
| `Another process (pid 4242 on studio) is saving to this Library. Try again; if no other botticelli is running, delete <root>/index.lock` | Em `failed`: outra sessão segurou a Library por mais de 10 segundos |

### `remove`

Apaga Refs salvas de um Board: a imagem, o Sidecar e a entrada no `index.json`. **Apaga do disco**, só dentro da Library, e não dá para desfazer. A ferramenta é marcada com `destructiveHint: true`, então um cliente MCP que respeita as anotações pode perguntar a você antes.

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `refs` | string[] | obrigatório | De 1 a 36. Um Handle (`p:3f9a` do `library`, ou `#3` do último resultado), o nome do arquivo da imagem, ou o `path` que o `library` mostra |
| `board` | string | obrigatório | O nome ou o slug do Board. Uma cópia em outro Board fica |

Requisição:

```json
{
  "refs": ["p:9dc1", "03_d3569e9409f2eebb.jpg"],
  "board": "poster typography"
}
```

Resultado (o formato, não uma execução capturada):

```json
{
  "board": "poster typography",
  "removed": [
    {
      "input": "p:9dc1",
      "stable": "p:9dc1",
      "title": "Habitat 67 Poster Brutalism Moshe Safdie🔺",
      "path": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png"
    }
  ],
  "failed": [
    { "input": "03_d3569e9409f2eebb.jpg", "error": "\"03_d3569e9409f2eebb.jpg\" is not in the Board \"poster typography\"" }
  ]
}
```

- Os números de um Moodboard (`Tab. 07`) não são Handles. `#7` é a sétima Ref da última busca. Use a ferramenta `library` para achar a Ref, e confira o título.
- Ela só apaga um arquivo que está listado naquele Board, que o `save` escreveu (o nome e o Sidecar dizem isso) e que é um arquivo comum na pasta do próprio Board. Nunca apaga a pasta do Board, o `moodboard.html` nem um arquivo que você adicionou.
- Uma ref que falha não interrompe as outras. Quando todas falham, a chamada volta com `isError` marcado.
- O `moodboard.html` ainda mostra uma Ref removida até você rodar o `moodboard` de novo.
- Na mesma sessão, o `save` com o Handle `stable` baixa de novo uma Ref removida, se a Source ainda a tiver.

**Erros**

| Mensagem | Causa |
|---|---|
| `There is no Board "nope" in the Library. It has: poster typography, warm light` | Não há Board com esse nome |
| `"<file>" is not in the Board "<name>"`, `The ref is not in the Board "<name>"` | Em `failed`: nada do que está listado ali corresponde |
| `"<file>" was not written by save, so it is not removed. Delete it by hand if you do not want it` | Em `failed`: o arquivo está listado, mas o nome ou o Sidecar não é o que o `save` escreve, ou é um symlink |

Os erros sobre o lock e sobre uma Library fora do projeto são os mesmos do [`save`](#save).

### `moodboard`

Monta a página HTML estática de um Board. **Escreve em disco**: exatamente um arquivo, `<library>/<board>/moodboard.html`.

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `board` | string | obrigatório | Um Board que tenha Refs salvas. O nome que você deu ao `save`, ou o slug dele |

Requisição:

```json
{
  "board": "poster typography"
}
```

Resultado:

```json
{
  "path": "/home/you/project/refs/poster-typography/moodboard.html",
  "refs": 3,
  "palette": ["#e8eeea", "#1e1d1e", "#5b5b5b", "#96968b", "#fc719b"]
}
```

A página é HTML e CSS puros, sem script. Ela mostra as Refs com as suas notas, a paleta combinada e os créditos, no visual da [Identidade visual](../brand.md). Rode de novo depois de salvar mais e ela substitui a página. Nunca toca nas imagens, nos Sidecars nem no `index.json`. Veja [Biblioteca e moodboards](./library-and-moodboards.md#moodboards).

![Uma página de Moodboard para o Board poster typography](../assets/examples/moodboard.jpg)

**Erros**

| Mensagem | Causa |
|---|---|
| `Board "nothing here" has no saved refs` | Não há Board com esse nome, ou ele está vazio |
| `<path> is a directory` | Há uma pasta onde o `moodboard.html` deveria ficar |
| `Path <path> is outside the library (<root>)` | A pasta do Board resolve para fora da Library |

### `library`

O que já está salvo. O agente pode conferir antes de buscar algo que o projeto talvez já tenha, inclusive em outra sessão. Não renumera. **Somente leitura**, e não consulta nenhuma Source.

| Parâmetro | Tipo | Padrão | Notas |
|---|---|---|---|
| `board` | string | nenhum | Sem ele, você recebe a lista de Boards. Com ele (um nome ou um slug), as Refs salvas daquele Board |
| `limit` | inteiro de 1 a 100 | `search.limit`, senão 24 | Quantas Refs, das mais novas para as mais antigas |
| `offset` | inteiro a partir de 0 | `0` | Quantas pular. Passe o `next` do resultado anterior |

Sem `board`:

```json
{ "boards": [{ "board": "poster typography", "refs": 3 }, { "board": "warm light", "refs": 1 }] }
```

Com `{ "board": "poster typography", "limit": 2 }`, cortado (caminho encurtado, capturado em 2026-12-23):

```json
{
  "board": "poster typography",
  "total": 3,
  "refs": [
    {
      "stable": "p:f811",
      "source": "pinterest",
      "title": "BRUTALISM — Architectural Poster Design | Experimental Typography⭐",
      "width": 797,
      "height": 1125,
      "sourceDomain": "tr.ee",
      "author": "fionamagnamsc",
      "palette": ["#adabac", "#262526", "#5e5e5e", "#b31112", "#7b2e2d"],
      "savedAt": "2026-12-23T21:41:39.062Z",
      "path": "/home/you/project/refs/poster-typography/03_d3569e9409f2eebb.jpg"
    },
    "…"
  ],
  "next": 2
}
```

Cada Ref mostra os mesmos campos do `search`, mais o `note` quando existe, `savedAt` e o `path` da imagem. Um Sidecar pode vir com um projeto clonado, então um `savedAt` que não é uma data ISO fica de fora, um `note` perde os caracteres de controle (as quebras de linha ficam) e o que passa de 500 caracteres, e uma Ref com `source` ou `key` de mais de 64 ou 300 caracteres é pulada. O Handle `stable` dela funciona em `look`, `palette` e `get` pelo resto da sessão. Um item cuja imagem ou Sidecar está ausente, quebrado ou fora da Library é pulado. Uma Ref de uma Source que não está instalada não tem `stable`. Quando o `index.json` falta ou está quebrado, a lista é feita a partir dos Sidecars e o resultado avisa em `rebuilt`; nada é escrito.

**Erros**

| Mensagem | Causa |
|---|---|
| `There is no Board "nope" in the Library. It has: poster typography, warm light` | Não há Board com esse nome |

Os erros sobre uma Library fora do projeto são os mesmos do [`save`](#save).

## Check (conferir)

### `health`

Confere cada Capability de cada Source com uma pequena requisição de verdade cada. Uma Source pode consertar um endpoint quebrado no caminho: uma checagem que falha pode acionar o [Hunter](./resilience.md#hunter-e-health). **Grava em disco** só quando o Hunter promove um Candidate, no arquivo de endpoints aprendidos (`~/.config/botticelli/endpoints.json`), nunca no seu projeto. Sem parâmetros.

Requisição:

```json
{}
```

Resultado (o formato, sem login, com um endpoint de busca que precisou ser recuperado; não é uma execução capturada):

```json
{
  "sources": [
    {
      "source": "pinterest",
      "login": { "loggedIn": false },
      "checks": [
        { "capability": "search", "ok": true, "endpoint": "NewSearchResource", "hunted": true, "recovered": { "resource": "NewSearchResource" }, "ms": 9120 },
        { "capability": "get", "ok": true, "endpoint": "PinResource", "ms": 410 },
        { "capability": "related", "ok": true, "endpoint": "RelatedModulesResource", "ms": 655 },
        { "capability": "collection", "ok": true, "endpoint": "BoardFeedResource", "ms": 980 },
        { "capability": "visualSearch", "ok": false, "skipped": "needs a Pinterest login (a cookie file at the default path or BOTTICELLI_PINTEREST_COOKIE_FILE)", "ms": 0 }
      ]
    },
    {
      "source": "arena",
      "checks": [
        { "capability": "collection", "ok": true, "ms": 820 },
        { "capability": "get", "ok": true, "ms": 210 },
        { "capability": "search", "ok": false, "skipped": "searching Are.na needs a token of a Premium account, …", "ms": 0 }
      ]
    }
  ]
}
```

As Sources são conferidas uma de cada vez, em ordem. Em cada checagem:

| Campo | Significado |
|---|---|
| `capability` | `search`, `get`, `related`, `collection`, `visualSearch` |
| `ok` | A sondagem respondeu com pelo menos uma Ref |
| `endpoint` | O recurso que respondeu, quando `ok` |
| `error` | Por que falhou, por exemplo `answered with no refs` ou o erro da Source |
| `skipped` | Por que não rodou, por exemplo porque precisa de login |
| `hunted` | O Hunter rodou durante esta checagem |
| `recovered` | O Hunter achou um recurso que funciona, agora o primeiro no Endpoint registry |
| `ms` | Quanto tempo a checagem levou |

Uma Source que tem login acrescenta um objeto `login` ao lado de `checks`. Ele traz só caminhos e datas, nunca o cookie:

| Campo | Significado |
|---|---|
| `loggedIn` | Há uma sessão em uso agora |
| `from` | `default` (o arquivo de cookie padrão) ou `env` (`BOTTICELLI_PINTEREST_COOKIE_FILE`). Ausente quando nenhum arquivo foi encontrado |
| `file` | O caminho do arquivo de cookie |
| `expires` | A expiração do cookie de sessão, `YYYY-MM-DD`, quando o arquivo a traz (um `cookies.txt` Netscape traz; uma linha de cabeçalho `Cookie` não) |
| `warning` | Por que o login não está funcionando (um arquivo recusado, uma sessão expirada), ou que ele expira em menos de 7 dias |

Um exemplo com login: `"login": { "loggedIn": true, "from": "default", "file": "/Users/voce/.config/botticelli/pinterest.cookie", "expires": "2027-11-30" }`.

Uma Source sem checagem dá `{ "source": "<id>", "status": "no health check" }`. Uma Source cuja checagem lança um erro dá `{ "source": "<id>", "error": "<mensagem>" }`, e a chamada ainda dá certo. Cada caçada pode levar até 30 segundos, então um `health` que caça pode durar mais que um cliente com timeout curto de ferramenta. `BOTTICELLI_HUNTER=off` confere sem caçar. O código está em `src/server/tools/health.ts` e, para o Pinterest, em `health()` de `src/sources/pinterest/pinterest.ts`.

### `login`

Entra no login de uma Source numa janela de navegador de verdade. O botticelli abre um Chromium na página de login da própria Source, com um perfil novo só dele. Você entra ali, e o botticelli grava a sessão sozinho. Nenhuma senha, cookie ou outro segredo passa pelo chat. **Bloqueia** até o login ser confirmado, você fechar a janela, ou passarem 5 minutos. Quando o cliente cancela a chamada (ou o timeout de ferramenta dele a encerra), a janela fecha e nada é gravado. Um cliente que manda um progress token recebe uma notificação de progresso na hora e depois a cada 10 segundos enquanto a janela está aberta, o que mantém viva uma chamada com timeout curto. **Grava em disco** de um jeito só: o arquivo de cookie, com modo 0600, trocado de forma atômica (no Pinterest, `~/.config/botticelli/pinterest.cookie`, ou o caminho de `BOTTICELLI_PINTEREST_COOKIE_FILE` quando ela está definida, veja [Login](./login.md#entrar-login)). Só os cookies de `pinterest.com`, `www.pinterest.com` e dos hosts regionais `xx.pinterest.com` (por exemplo `br.pinterest.com`) são guardados. A ferramenta não é somente leitura e não é destrutiva, e alcança o mundo aberto (o site de verdade), então um cliente que respeita as anotações pode perguntar antes de abrir a janela.

| Parâmetro | Tipo | Significado |
|---|---|---|
| `source` | string | O id de uma Source, por exemplo `pinterest`. Só um id é aceito; ele nunca vira caminho |

Requisição:

```json
{ "source": "pinterest" }
```

Resultado (o formato, não uma execução capturada):

```json
{ "source": "pinterest", "message": "Logged in to Pinterest. The session is saved at /Users/voce/.config/botticelli/pinterest.cookie (readable only by you) and expires on 2027-11-30." }
```

Quando o cookie não tem data de expiração, a mensagem termina com `and has no expiry date.` As outras respostas voltam como erro, e nada é gravado:

| Mensagem | Significado |
|---|---|
| `The Pinterest login was cancelled: the window was closed before logging in. Nothing was saved.` | Você fechou a janela antes de entrar |
| ``The Pinterest login timed out: no login within 5 minutes. Nothing was saved. Run `login pinterest` again.`` | Ninguém entrou em 5 minutos |
| ``botticelli could not confirm the Pinterest login: Pinterest did not answer the check (its visual search endpoint may have changed). Nothing was saved. Run `health` to check the endpoints, then `login pinterest` again.`` | Apareceu uma sessão, mas o Pinterest nunca respondeu à conferência de login antes do prazo |
| `No browser for the Pinterest login (<motivo>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable. Or make the cookie file by hand (see the Login guide).` | O botticelli não achou um Chrome ou Chromium para abrir |
| `The Pinterest login was cancelled: the request was cancelled, so the window was closed. Nothing was saved.` | O cliente MCP cancelou a chamada, ou o timeout dele a encerrou |
| `A Pinterest login window is already open` | Um segundo `login` com uma janela já aberta |
| `pinterest has no interactive login` | A Source não entra desse jeito |

Um id de Source desconhecido também volta como erro. Um login bem-sucedido vale já na próxima chamada, sem reiniciar.

O mesmo funciona num terminal, e não precisa que o servidor MCP inicie: `botticelli login pinterest`. Ele imprime `A browser window is opening: log in to pinterest there. botticelli waits up to 5 minutes.` no stderr, depois a mensagem, e sai com 0. Um login que falha sai com 1; um id de Source errado sai com 2.

O código está em `src/server/tools/login.ts` e `src/server/cli.ts`.

### `logout`

Sai do login de uma Source: apaga o login que o botticelli guarda para ela no caminho padrão, então a próxima chamada é anônima, sem reiniciar. **Grava em disco** de um jeito só: apaga o arquivo de cookie padrão (no Pinterest, `~/.config/botticelli/pinterest.cookie`, veja [Login](./login.md#ativar)). Mais nada é apagado. Um login definido por `BOTTICELLI_PINTEREST_COOKIE_FILE` não é tocado; a resposta manda tirar a variável da config do MCP.

| Parâmetro | Tipo | Significado |
|---|---|---|
| `source` | string | O id de uma Source, por exemplo `pinterest`. Só um id é aceito; ele nunca vira caminho |

Requisição:

```json
{ "source": "pinterest" }
```

Resultado (o formato, não uma execução capturada):

```json
{ "source": "pinterest", "message": "Logged out of Pinterest: deleted /Users/voce/.config/botticelli/pinterest.cookie. The next call is anonymous." }
```

Quando não há arquivo, a mensagem é `Not logged in to Pinterest: there is no cookie file at <path>.` Com a variável de ambiente definida, é `The Pinterest login comes from BOTTICELLI_PINTEREST_COOKIE_FILE (<path>). botticelli deleted nothing: remove that variable from the MCP config to log out.` Uma Source desconhecida, ou sem login, volta como erro.

A ferramenta é marcada `destructiveHint: true` (e não somente leitura), então um cliente MCP que respeita as anotações de ferramenta pergunta antes de rodá-la. Assim uma chamada vinda de prompt injection não tira seu login em silêncio.

O mesmo funciona num terminal, e não precisa que o servidor MCP inicie: `botticelli logout pinterest`. Ele imprime a mensagem e sai com 0; um id de Source errado sai com 2.

Enquanto o login de uma Source está expirado, todo resultado de ferramenta traz uma linha de texto extra, `Notice: <mensagem>`, depois do conteúdo de sempre ([Login](./login.md#como-funciona)). O código está em `src/server/tools/login.ts` e `src/server/cli.ts`.

## Filtros do arquivo de configuração

Defina os padrões uma vez no `botticelli.config.json` e `search`, `related`, `collection` e `visual_search` os usam sempre. Esta configuração de projeto pede imagens em retrato e largas, e 6 Refs por página:

```json
{
  "filters": { "minWidth": 1000, "orientation": "portrait", "media": "image" },
  "search": { "limit": 6 }
}
```

Aí o `search` só com uma query (`{"query": "editorial photography warm light"}`) devolve isto, cortado:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:42c0",
      "source": "pinterest",
      "title": "The Scent of Light 03",
      "width": 1792,
      "height": 2688,
      "sourceDomain": "instagram.com",
      "author": "fromunilog",
      "palette": ["#322a20", "#52321f", "#d7ba86", "#c07937", "#854924"]
    },
    "…"
  ],
  "dropped": [
    { "reason": "min-width: under 1000", "count": 18 },
    { "reason": "blocked domain: payhip.com", "count": 1 },
    { "reason": "low-res", "count": 4 }
  ],
  "next": "…"
}
```

A Source leu 29 Refs para achar seis que passam (capturado em 2026-12-23). Passe o `next` como `cursor` para continuar dali. Veja [Receitas](./recipes.md#presets-de-filtro-no-arquivo-de-config).

## Solução de problemas / FAQ

Mais respostas: [FAQ](./faq.md) e [Solução de problemas](./troubleshooting.md).

**Por que não consigo chamar o `related` em um resultado de busca?** Só sem login. A busca do Pinterest sem login devolve Refs sem id de pin, então não há nada para consultar (medido em 2026-12-02). Cole um link de pin, ou configure um [login](./login.md): com ele, os resultados de busca têm ids reais e o `related` encadeia (testado em 2026-12-05).

**O que acontece quando uma Source não consegue fazer algo?** A ferramenta devolve um erro claro que nomeia a Source e a Capability. Um `CapabilityError` carrega o motivo.

**Os Handles são guardados entre sessões?** Não. Um Handle vive em uma sessão MCP. O que persiste são os arquivos da Library.

**O que o `crop` faz no `visual_search`?** Ele limita a busca a uma região da imagem do pin, para você pedir "mais como esta parte". `{ "x": 0, "y": 0, "w": 1, "h": 0.5 }` é a metade de cima. Deixe de fora para usar a imagem inteira. Os números são frações da imagem a partir do canto superior esquerdo.

**Por que o `search` devolve menos Refs que o meu `limit`?** A Source lê até 12 páginas para completar o `limit`, mas filtros muito rígidos ainda podem deixar menos, e o Pinterest encerra alguns feeds mais cedo. Passe o `next` como `cursor` para receber mais.
