<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Receitas

> **Status:** pronto (M3b, #4). Todas as receitas usam as ferramentas já construídas. As chamadas e os resultados mostrados foram capturados do servidor real, contra o Pinterest ao vivo, em 2026-12-02. Os seus resultados vão ser diferentes, porque o Pinterest muda.

## Em um minuto

Cada receita traz um prompt para você colar no seu agente e explica o que o agente faz com as ferramentas do botticelli. Você não precisa citar as ferramentas no prompt: o agente escolhe. Citá-las é válido quando você quer um passo específico. A referência de cada param está em [Tools](./tools.md).

1. [Do brief ao Moodboard](#do-brief-ao-moodboard)
2. [Combinar com a paleta de uma marca](#combinar-com-a-paleta-de-uma-marca)
3. [Mais como este](#mais-como-este)
4. [Importar um board do Pinterest para a Library](#importar-um-board-do-pinterest-para-a-library)
5. [Presets de filtro no arquivo de config](#presets-de-filtro-no-arquivo-de-config)
6. [Comparar duas direções lado a lado](#comparar-duas-direções-lado-a-lado)
7. [Dar crédito às suas referências](#dar-crédito-às-suas-referências)

## Do brief ao Moodboard

Você tem um brief e quer uma página para enviar a um cliente ou a um designer.

**Prompt**

> Encontre referências visuais para "brutalist poster typography". Só imagens em retrato, com pelo menos 600 px de largura, sem lojas. Mostre uma contact sheet. Eu escolho as que gostar, depois salve em um Board chamado "poster typography" e monte o moodboard.

**O que acontece**

1. `search` com `sheet: true`, `minWidth: 600` e `orientation: "portrait"`. O agente recebe Refs numeradas e uma Sheet. A chamada exata e a Sheet estão em [Tools](./tools.md#search).
2. Você olha a Sheet e diz "1, 2 e 4". O agente pode chamar `look` antes, se você quiser ver essas imagens maiores.
3. `save` com esses Handles e o nome do Board (`{"refs": ["#1", "#2", "#4"], "board": "poster typography"}`).
4. `moodboard` para esse Board. O agente te passa o caminho de `refs/poster-typography/moodboard.html`. Abra no navegador.

```json
{
  "path": "/home/you/project/refs/poster-typography/moodboard.html",
  "refs": 3,
  "palette": ["#e8eeea", "#1e1d1e", "#5b5b5b", "#96968b", "#fc719b"]
}
```

![Uma página de Moodboard para o Board poster typography](../assets/examples/moodboard.jpg)

Os mesmos passos, como uma primeira sessão, estão em [Primeiros passos](./getting-started.md).

## Combinar com a paleta de uma marca

Você tem as cores de uma marca e quer referências próximas a elas. Nenhuma ferramenta busca por cor. O agente compara as paletas por você.

**Prompt**

> As cores da minha marca são #3a2a1c, #efe3c8, #c47b6c, #62809b e #d2a653. Busque "editorial poster, warm paper" com 12 resultados, pegue a paleta de cada resultado e diga quais cinco ficam mais perto das minhas cores. Mostre essas cinco em uma sheet.

**O que acontece**

1. `search` por 12 Refs. Cada Ref já traz uma `palette` no resultado (até 5 cores), porque o servidor lê cada thumbnail.
2. `palette` nos Handles quando o agente quer a paleta combinada de um conjunto, ou a paleta de uma Ref que ele só tem por URL. Uma chamada aceita até 36 refs.

Para duas Refs de uma busca anterior, `{"refs": ["#1", "#2"]}` devolveu:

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

3. O agente compara as suas cores com cada paleta e escolhe.
4. `look` nos cinco Handles mostra as imagens lado a lado.

A comparação é um julgamento do próprio agente. A `palette` dá a ele os números: `palette` por ref e `set` para o grupo. As cores vêm da thumbnail de 236 px, então são próximas, não exatas.

## Mais como este

Você achou um pin de que gostou e quer mais parecidos.

**Prompt**

> Gostei deste pin: https://www.pinterest.com/pin/1128714725389331478/ . Mostre os detalhes, depois encontre mais 8 parecidos e coloque numa sheet.

**O que acontece**

1. `get` com a URL. O resultado traz os detalhes completos e um Handle `stable`. A chamada é `{"ref": "https://www.pinterest.com/pin/1128714725389331478/"}` (resultado em [`get`](./tools.md#get)).

2. `related` com esse Handle (ou com a URL de novo). Adicione `sheet: true` para receber também uma Sheet. A chamada aqui foi `{"ref": "p:7dd2", "limit": 8}`. O resultado, reduzido a alguns campos por Ref:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:55dd",
      "title": "Ui ux for the time management app",
      "width": 571,
      "height": 793,
      "sourceDomain": "behance.net",
      "author": "interfacehub"
    },
    {
      "handle": "#2",
      "stable": "p:0a3b",
      "width": 1600,
      "height": 1200,
      "author": "luke463450038"
    },
    "…"
  ],
  "dropped": [
    { "reason": "blocked domain: payhip.com", "count": 1 }
  ],
  "next": "eyJza2lwIjo4fQ"
}
```

3. Você escolhe, e o agente chama `save` ou `look`.

Dois limites para saber. Primeiro, `related` precisa de um pin de verdade, então você parte de um link de pin copiado no navegador. Sem login, Refs vindas de `search` ou `collection` não têm pin id, então `related` as recusa. Segundo, as Refs que `related` devolve também não têm pin id, então você não consegue encadear: é um salto só. Com o [login](./login.md) opcional, os resultados de busca têm ids reais e o `related` encadeia. Veja [Solução de problemas](./troubleshooting.md#uma-ref-de-search-não-funciona-em-related).

## Importar um board do Pinterest para a Library

Você tem um board de que gosta (seu ou de qualquer pessoa, se for público) e quer as imagens dele, com crédito, no disco.

**Prompt**

> Importe os 12 primeiros pins de https://www.pinterest.com/candidasintbk/magazine-typography/ para um Board chamado "magazine typography". Mostre a sheet primeiro e pule o que não for tipografia.

**O que acontece**

1. `collection` com a URL do board (`<user>/<board>` também funciona), `limit: 12` e `sheet: true`. O resultado também diz o que é o board:

`{"url": "https://www.pinterest.com/candidasintbk/magazine-typography/", "limit": 12, "sheet": true}`. As Refs estão reduzidas aqui:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:4b90",
      "title": "Minimal Gothic Fonts for Elegant Poster Designs and Branding🔺",
      "width": 1143,
      "height": 2048,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk"
    },
    {
      "handle": "#2",
      "stable": "p:cceb",
      "title": "Minimal Business Logo Ideas: Create Modern, Geometric Lines Fonts for Impact🔺",
      "width": 1000,
      "height": 1500,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk"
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

O resultado também tem um objeto `collection` com `name`, `count` e `owner` do board (veja [`collection`](./tools.md#collection)).

2. O agente olha a Sheet e escolhe. Depois, `save` com os Handles. Esta é uma chamada real para `#1`, `#2` e `#3`:

```json
{
  "board": "magazine typography",
  "saved": [
    {
      "input": "#1",
      "stable": "p:4b90",
      "path": "/home/you/project/refs/magazine-typography/01_db588f9a73c418d0.png",
      "sidecarPath": "/home/you/project/refs/magazine-typography/01_db588f9a73c418d0.png.json",
      "bytes": 1008924
    },
    {
      "input": "#2",
      "stable": "p:cceb",
      "path": "/home/you/project/refs/magazine-typography/02_2cd81cc327734db2.png",
      "sidecarPath": "/home/you/project/refs/magazine-typography/02_2cd81cc327734db2.png.json",
      "bytes": 177228
    },
    "…"
  ],
  "failed": []
}
```

Cada imagem salva ganha um Sidecar (o arquivo `.json` ao lado dela), e o Sidecar guarda em `ref.collection` o board de onde ela veio. Veja [Library and moodboards](./library-and-moodboards.md#campos-do-sidecar).

`collection` aceita no máximo 100 Refs, e `save` aceita no máximo 36 por chamada. Para um board grande, o agente salva em lotes. A URL do board precisa ser pública. Um board privado dá `Pinterest board_info failed on every known endpoint: BoardResource: Board not found.` Boards privados com [login](./login.md) não foram testados.

## Presets de filtro no arquivo de config

Você sempre quer o mesmo tipo de resultado: sem lojas, só retrato, largo o bastante para imprimir. Coloque isso uma vez em `botticelli.config.json`, na pasta do seu projeto.

```json
{
  "filters": {
    "minWidth": 1000,
    "orientation": "portrait",
    "media": "image"
  },
  "search": { "limit": 6 }
}
```

- Os sites de lojas e de banco de imagens vêm bloqueados por padrão. Para usar a sua própria lista, defina `filters.blockDomains`. Ela **substitui** a lista embutida, então inclua todos os domínios que você ainda quer bloquear. Uma lista vazia `[]` não bloqueia nada.
- `minWidth` descarta Refs mais estreitas que esse valor. Uma Ref de largura desconhecida passa.
- `orientation` é um entre `any`, `portrait`, `landscape`, `square`.
- `search.limit` é quantas Refs `search`, `related` e `collection` pedem quando a chamada não traz `limit`.

Reinicie o servidor depois de editar o arquivo. Ele é lido uma vez, na partida.

**Prompt**

> Busque "editorial photography warm light".

**O que acontece.** `search` só com a query. Os filtros do arquivo se aplicam. Este é o resultado real, resumido, de um projeto com o arquivo acima:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:42c0",
      "title": "The Scent of Light 03",
      "width": 1792,
      "height": 2688,
      "sourceDomain": "instagram.com",
      "author": "fromunilog"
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

A Source leu 29 Refs para achar seis que passam (capturado em 2026-12-23). Um filtro muito apertado ainda pode deixar menos Refs que o `limit`. Afrouxe o filtro ou peça ao agente a próxima página.

Para ignorar o arquivo em uma busca, diga isso no prompt: "busque de novo sem largura mínima". O agente passa `filters: {"minWidth": 1}` (o valor precisa ser um número inteiro maior que zero). Todas as chaves estão em [Configuration](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson).

## Comparar duas direções lado a lado

Você tem duas ideias e quer ver uma ao lado da outra.

**Prompt**

> Busque "swiss international style poster" e "brutalist poster", 6 resultados cada. Escolha os três melhores de cada, e mostre os seis juntos com look para eu comparar.

**O que acontece**

1. `search` para a primeira direção. O agente anota os Handles `stable` das suas três escolhas, como `p:96aa`.
2. `search` para a segunda direção. Isso **renumera**: `#1` agora significa uma Ref da segunda busca. Os Handles stable do passo 1 continuam valendo. É por isso que o agente os usa.
3. `look` com os seis Handles stable em uma lista:

```json
{
  "refs": [
    {
      "input": "p:96aa",
      "stable": "p:96aa"
    },
    {
      "input": "p:d1da",
      "stable": "p:d1da"
    },
    {
      "input": "p:ca95",
      "stable": "p:ca95"
    },
    {
      "input": "p:9dc1",
      "stable": "p:9dc1"
    },
    {
      "input": "p:c512",
      "stable": "p:c512"
    },
    {
      "input": "p:3b5f",
      "stable": "p:3b5f"
    }
  ],
  "failed": []
}
```

`look` responde com uma Sheet das seis imagens, e cada célula é rotulada com o seu Handle stable, para você distinguir as duas direções: as três primeiras vieram da primeira busca. `look` não renumera, então `#1…#n` continua apontando para a segunda busca.

## Dar crédito às suas referências

As imagens do Pinterest pertencem aos seus criadores. Você guarda a origem junto com cada imagem para poder dar o crédito ([Privacy and terms](./privacy-and-terms.md#uso-como-referência-e-crédito)).

**Prompt**

> Salve estas três no Board "poster typography" e monte o moodboard. Depois me dê a linha de crédito de cada uma.

**O que acontece**

1. `save`. Ao lado de cada imagem, um Sidecar (`01_….png.json`) registra a origem: `ref.pageUrl`, `ref.sourceLink`, `ref.sourceDomain`, `ref.author` e `ref.collection`.
2. `moodboard`. A página lista, em cada imagem, um número, o título, o autor e um link, e uma lista de créditos no rodapé. Esta é a lista de créditos do Board salvo na primeira receita, resumida (o atributo `rel` foi omitido):

```html
<ol class="credits">
<li value="1">candidasintbk · source <a href="https://trimrly.com/tajqH">https://trimrly.com/tajqH</a></li>
<li value="2">moonsight_agency · source <a href="https://www.behance.net/gallery/229732641/Poster-Expo-Vol-I">https://www.behance.net/gallery/229732641/Poster-Expo-Vol-I</a></li>
…
</ol>
```

3. O agente lê os Sidecars (são arquivos JSON simples no seu projeto) e escreve as linhas de crédito.

Leia os créditos com cuidado. `author` é a conta do Pinterest que fixou a imagem. Muitas vezes é um colecionador, não o criador. `sourceLink` é para onde o pin aponta, e pode ser um encurtador de links, como mostra a primeira linha. Para trabalho que você publica, siga o `sourceLink` até o criador de verdade e peça permissão.
