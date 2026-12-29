<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Resiliência

![TAB. III — Resilientia](../assets/plates/tab-iii-resilientia.jpg)

> **Status:** o Endpoint registry, o failover, a extração por formato e os timeouts estão prontos (M1). O Hunter e a ferramenta `health` estão prontos (M4, #5).

## Em um minuto

O Pinterest não tem API pública de busca, e os recursos web que ele serve mudam sem aviso. O botticelli se prepara para isso. Cada Capability tem uma lista ordenada de jeitos de chamá-la (Candidates). Quando o primeiro falha, o próximo é tentado, e o que funcionou fica guardado em disco. Os pins são encontrados pelo formato, não por um caminho fixo, então pequenas mudanças no JSON não quebram a leitura. Quando todos os Candidates falham, o Hunter olha como o site de verdade faz hoje e aprende o jeito novo.

## Endpoint registry

Um Endpoint registry (registro de endpoints) liga cada Capability a uma lista ordenada de Candidates.

O arquivo `src/sources/pinterest/endpoints.default.json` traz os padrões:

| Capability | Candidates, em ordem |
|---|---|
| `search` | `BaseSearchResource` |
| `related` | `RelatedPinFeedResource`, depois `RelatedModulesResource` |
| `pin` | `PinResource` |
| `board_info` | `BoardResource` |
| `board` | `BoardFeedResource` |

O `RelatedPinFeedResource` funciona sem login. O `RelatedModulesResource` precisa de login (medido em 2026-12-02), então ele é um reserva para uma sessão com login.

### Candidates e placeholders

Um Candidate é um jeito de chamar uma Capability:

```json
{
  "resource": "RelatedPinFeedResource",
  "handler": "www/pin/[id].js",
  "sourceUrl": "/pin/{pin}/",
  "options": { "pin": "{pin}", "field_set_key": "unauth_react", "source": "unknown", "top_level_source": "unknown", "top_level_source_depth": 1 }
}
```

| Campo | Papel |
|---|---|
| `resource` | O nome do recurso na URL: `/resource/<resource>/get/` |
| `handler` | Enviado no cabeçalho `X-Pinterest-PWS-Handler` |
| `sourceUrl` | O valor `source_url` da query. Pode ter placeholders |
| `options` | O objeto `options` dentro do valor `data` da query. Pode ter placeholders |

Os placeholders são `{name}` dentro de qualquer string, inclusive em valores aninhados. Eles são preenchidos com as variáveis da chamada. Um placeholder sem variável fica como foi escrito.

| Placeholder | Preenchido com | Usado por |
|---|---|---|
| `{query}` | O texto da busca | `search` |
| `{query_uri}` | O texto da busca, codificado para URL | `search` |
| `{pin}` | O id numérico do pin | `related`, `pin` |
| `{username}`, `{slug}` | Partes da URL do board | `board_info` |
| `{board_path}` | `/<user>/<board>/` | `board_info`, `board` |
| `{board_id}` | O id devolvido por `board_info` | `board` |

### Promoção e persistência

- `candidates(capability)` devolve primeiro os Candidates aprendidos, depois os padrões, sem duplicatas (um Candidate é o mesmo quando resource, handler, sourceUrl e options são todos iguais).
- Quando um Candidate responde de verdade (Refs, o pin pedido ou um board) depois que um anterior falhou na mesma chamada, ele é promovido: vai para a frente e o Endpoint registry é escrito em disco.
- Arquivo: `BOTTICELLI_ENDPOINTS_FILE`, senão `~/.config/botticelli/endpoints.json`. A pasta é criada se não existir. No macOS e no Linux o arquivo é gravado só para o dono (`0600`, também por cima de um arquivo antigo).
- O arquivo é um objeto JSON do nome da Capability para uma lista de Candidates. Entradas com formato ruim são ignoradas. Um arquivo ilegível conta como vazio.
- O arquivo é lido uma vez, quando a Source Pinterest é criada. Um processo em execução não o lê de novo para escolher um Candidate. Antes de gravar uma promoção, ele lê o arquivo de novo e muda só aquela Capability, então vários servidores no mesmo arquivo guardam o que cada um aprendeu. O arquivo novo substitui o antigo de uma vez, então nenhum processo lê metade dele.
- O arquivo pode ser um link simbólico, por exemplo para os seus dotfiles. O link fica, e o arquivo para o qual ele aponta é gravado, ou criado quando ainda não existe.
- `promote` nunca lança erro. Se não conseguir escrever, imprime `[botticelli] could not save endpoint registry to <file>: <reason>` no stderr e segue em frente.

Para consertar um endpoint quebrado por conta própria, adicione um Candidate. Veja [CONTRIBUTING.md](../../CONTRIBUTING.md#fixing-a-broken-endpoint).

## Regras de failover

Estas regras estão em `call()` em `src/sources/pinterest/pinterest.ts` e são testadas em `test/pinterest/failover.test.ts`.

1. **Erros de rede nunca fazem failover.** Um `NetworkError` (DNS, TCP, TLS, timeout, um corpo travado ou cortado) encerra a chamada na hora, com as páginas já lidas quando houver ([Proteções de paginação](#proteções-de-paginação)). Outro endpoint não conserta a sua conexão.
2. **Só um `SourceError` faz failover.** Isso é um status de erro HTTP, um erro no nível do recurso dentro do JSON, ou um corpo que não é JSON.
3. **Só a primeira página faz failover.** Um bookmark pertence ao recurso que o emitiu, então as páginas seguintes de uma chamada ficam no Candidate que serviu a primeira.
4. **Um cursor prende a chamada ao Candidate que o emitiu.** O cursor diz o seu recurso, então a página 2 vai para lá mesmo quando outra chamada promoveu um Candidate diferente nesse meio-tempo. Vale também para um cursor sem bookmark: ele conta Refs da página daquele Candidate. Quando o recurso não está mais registrado, o cursor é recusado com `This cursor comes from an endpoint that Pinterest <capability> does not use now. Run the call again without the cursor.` Um cursor de uma versão anterior não diz o recurso e vai para o primeiro Candidate, como antes.
5. **A promoção precisa de uma falha antes, e de uma resposta útil.** Sucesso no primeiro Candidate não muda nada. Um reserva que responde sem Refs devolve essa página vazia, mas não é promovido nem salvo, então um primeiro Candidate que só estava ocupado por um momento volta na chamada seguinte.
6. **O erro diz o que foi tentado.** Ele aparece como `Pinterest <capability> failed on every known endpoint: <each message>`, ou `…on the endpoint that issued the cursor: …` nas regras 3 e 4. Ele traz o último status HTTP.

Uma chamada de resource segue no máximo 3 redirecionamentos, só por `https` e só para `pinterest.com`, `www.pinterest.com` ou um host regional `xx.pinterest.com`. Qualquer outro redirecionamento conta como falha daquele Candidate, e nada é enviado para lá.

Antes do failover, o transporte tenta de novo respostas `429` e `5xx` duas vezes, esperando 1 s e depois 2 s. Downloads de imagem e vídeo tentam de novo uma vez. Quando um `429` diz quanto esperar (`Retry-After`), uma espera de até 10 s é respeitada. Uma espera maior encerra a tentativa na hora, e o erro diz quanto tempo o Pinterest pede.

## Extração por formato

`extractRefs` percorre o corpo JSON inteiro e trata qualquer objeto como um pin quando ele tem um `id`, um `type` ausente ou `"pin"`, e pelo menos uma imagem em `images` cuja URL está em `https://*.pinimg.com/`. Não importa em qual chave de envelope ele estava (`results`, `data`, modules). A busca para na profundidade 40.

- Pins promovidos (anúncios) são descartados.
- Objetos com tipo que não são pins (stories, boards, usuários) são pulados, e os pins dentro deles não entram nos resultados.
- A melhor imagem é a primeira entre `orig`, `736x`, `564x`, `474x`, `236x`. Se não houver nenhuma delas, vale a versão mais larga que tiver uma URL utilizável.
- O extrator também devolve `raw`, a contagem de itens da página, até os pulados. A paginação para pelo `raw`, não pelo número de Refs que sobraram, então uma página feita só de anúncios não parece o fim do feed.
- Vídeos: ele prefere um MP4 de 720p e, quando consegue, deriva uma versão de arquivo único a partir de uma URL HLS.
- Paredes longas de hashtags nas descrições são cortadas para o texto mais as cinco primeiras tags.

## Proteções de paginação

Às vezes o Pinterest ignora o bookmark e repete a página um marcada com `-end-`. O paginador lida com isso:

- Uma página que não traz nada de novo é tentada de novo, até 3 vezes, esperando 300 ms, 600 ms, 900 ms. Sem bookmark, o cookie de sessão é limpo antes, porque uma sessão degradada continua servindo o mesmo feed curto.
- Em uma primeira chamada, um `-end-` cedo demais é tentado de novo quando a contagem de pins do board diz que deveria haver mais.
- Uma página é nova quando traz um pin que a chamada ainda não leu, mesmo um que o filtro de mídia descarta.
- Depois de duas páginas seguidas sem nada de novo, cada uma já relida, a chamada termina com o que tem. O `next` continua dali.
- Uma chamada lê no máximo 12 páginas.
- Quando uma releitura falha, vale a página já lida, se ela trouxe algum pin novo. Uma página que não trouxe nenhum conta como uma página que falhou. Quando uma página seguinte falha (um limite de taxa, um erro do servidor, uma conexão que caiu), a chamada devolve as Refs que tem, e o `next` retoma na página que falhou. Uma chamada só falha quando não tem nada para devolver.

## Timeouts

| O quê | Valor |
|---|---|
| Espera pelos cabeçalhos da resposta | 20 000 ms, ou `BOTTICELLI_TIMEOUT_MS` |
| Silêncio entre blocos do corpo | O mesmo valor. Um download longo não tem problema enquanto os bytes continuam chegando |
| Falha | Um `NetworkError` que diz o host. Ele menciona `BOTTICELLI_PROXY` quando nenhum proxy está definido |

Defina `BOTTICELLI_TIMEOUT_MS` com um número de 1 a 2147483647 (o máximo que um timer aguenta, uns 24 dias). Qualquer outro valor volta ao padrão.

### Cancelar uma chamada

`search`, `related`, `collection`, `get`, `visualSearch`, `health`, `fetchImage` e `fetchVideo` aceitam um `signal`. Quando ele aborta, a requisição ou a espera em andamento termina na hora, nada mais começa, e a chamada é rejeitada com o motivo do `signal`. Um cancelamento não diz nada sobre o endpoint: ele não é tentado de novo, não faz failover, não promove nada, não inicia caçada e não devolve página parcial. Uma caçada que já está rodando continua, porque outras chamadas podem estar esperando por ela; a chamada cancelada só para de esperar.

## Hunter e health

> **Status:** pronto (M4, #5). O Hunter roda sozinho; o `health` é uma ferramenta.

**O Hunter** roda quando todos os Candidates de uma Capability falham numa primeira chamada, e as falhas dizem que o próprio endpoint mudou ([Limites](#limites-do-hunter)).

1. Ele abre um Chrome ou Chromium sem interface com `playwright-core`, na [ordem de abertura do navegador](#ordem-de-abertura-do-navegador) abaixo, sempre com o sandbox do Chromium ligado. Ele nunca baixa um navegador ([ADR 0003](../adr/0003-no-native-deps.md)). O `playwright-core` é uma dependência opcional e só é carregado quando uma caçada roda de fato.
2. Ele carrega a página equivalente do site de verdade, montada a partir do Candidate padrão embutido (nunca de um aprendido), só em `https://www.pinterest.com`. Ele rola a página até três vezes.
3. Ele captura as respostas `/resource/<Nome>Resource/get/` com status 2xx cujo corpo contém `pinimg`, em qualquer host `https` do Pinterest (logado, o www redireciona para um host regional como `br.pinterest.com`). Ele para de rolar quando já tem um Candidate aceito que parece o feed principal da capacidade (`…SearchResource` para a busca, não `SearchTabResource`).
4. De cada requisição ele tira o `resource`, o cabeçalho `X-Pinterest-PWS-Handler`, o `source_url` e as `options`: da query de um GET, ou do corpo de formulário de um POST (`application/x-www-form-urlencoded`, no máximo 64 KB; qualquer outro corpo é recusado). A repetição é sempre um GET em `https://www.pinterest.com`, seja qual for o host ou o método que o site usou. Ele descarta as chaves de cada requisição (`bookmarks`, `request_identifier`, `client_tracking_params`) e troca os valores da própria chamada (`query`, `pin`, `board_id`, `board_path`, `username`, um recorte) por placeholders. Só valores inteiros são trocados: um segmento inteiro do caminho, o valor inteiro de um parâmetro da URL (a busca só em `q` ou `query`), o valor inteiro de uma opção na chave que o carrega (`query`, `pin_id`, `board_id`…). Assim uma busca por `pins` deixa `scope: "pins"` e `/search/pins/` como estão, e `arch` não mexe em `/search/`. Uma opção que é ela mesma uma URL (um `source_url` aninhado) vira modelo do mesmo jeito.
5. Ele ordena o que achou, os nomes mais prováveis primeiro (`Search` para a busca, `Related` para os relacionados…), no máximo cinco, e repete cada um sem o navegador. A repetição precisa responder de verdade: refs para uma busca ou um feed, o mesmo id de pin para o `get`, um board com id para um board.
6. O primeiro que responde é promovido: vai para a frente do Endpoint registry e é gravado no arquivo aprendido. O log no stderr diz `[botticelli] Hunter: search now uses <Resource>`.
7. Timeout: 30 segundos, do lançamento até a última repetição. O navegador sempre é fechado.

Quando a caçada falha, o erro da ferramenta mantém as falhas originais e acrescenta `; Hunter: <motivo>`.

O que o Hunter se recusa a guardar, porque uma requisição capturada é dado de terceiros:

| Recusado | Por quê |
|---|---|
| Uma requisição que não é https num host do Pinterest (www ou um host regional como `br.pinterest.com`), ou fora de `/resource/<Nome>Resource/get/` | Só os recursos do próprio site viram Candidates |
| Um nome de recurso que não é só letras terminando em `Resource` | Nada de truques de caminho na URL que ele monta |
| Um handler que não tem de 1 a 200 caracteres imprimíveis | Ele vai num cabeçalho |
| Um `source_url` que não é um caminho do mesmo site (`//…`, `https://…`, uma barra invertida, mais de 2000 caracteres) | A repetição fica no Pinterest |
| `options` que não são um objeto, ou passam de 16 KB | Mantém o arquivo aprendido pequeno e são |
| Nenhum placeholder para a identidade da chamada (`{query}` na busca, `{pin}` em related, `get` e busca visual, `{board_id}` ou `{board_path}` num board) | Uma busca capturada por "poster" responderia "poster" para sempre |
| A busca da chamada (3 caracteres ou mais; crua, com `%` ou com `+`), o id do pin ou o board ainda em algum lugar fora de um placeholder, URLs aninhadas e texto livre incluídos. Uma busca que é uma palavra das próprias requisições fixas do Pinterest (`pins`, `typed`, `search`…) não dá para distinguir e não é conferida | O arquivo aprendido guardaria uma busca privada, e a repetiria, para sempre |

#### Limites do Hunter

- Uma vez por Capability por processo. Todos os chamadores dividem essa caçada: uma chamada que falha enquanto ela roda espera por ela e depois repete o resultado com a própria busca. Uma caçada que falhou não se repete até o servidor reiniciar.
- Nenhuma caçada num erro de rede, numa entrada recusada, numa Capability sem suporte, ou numa chamada com `cursor` (essa chamada tem que ficar no endpoint que emitiu o cursor).
- Nenhuma caçada quando o endpoint está bem e a resposta é sobre outra coisa: um limite de requisições (`429`), um erro do servidor (`5xx`) como última resposta, ou um `404` com o `Pin not found` ou `Board not found` do próprio Pinterest. Uma recusa por falta de login (`401` ou `412`) não conta como última resposta: sem login, o reserva do `related` sempre dá uma, e ela não esconde um `5xx` do endpoint anterior. Uma chamada assim não gasta a caçada da sua Capability. Um nome de recurso que o Pinterest não conhece mais também responde `404`, mas sem `resource_response` (medido em 2026-12-28), então ele ainda aciona uma caçada.
- `BOTTICELLI_HUNTER=off` o desliga, no caminho automático e no `health` ([Configuração](./configuration.md#variáveis-de-ambiente-prontas)).
- Com login, o navegador recebe os cookies do login, só para `.pinterest.com`. Nenhum valor de cookie aparece num motivo, num log ou no resultado de uma ferramenta ([ADR 0004](../adr/0004-optional-login.md)).
- O navegador passa pelo mesmo proxy de toda outra requisição (`BOTTICELLI_PROXY`, depois as variáveis padrão). Um `usuário:senha` na URL do proxy vai para o navegador separado do servidor e nunca aparece num motivo ou num log.
- O navegador sempre roda com o sandbox do Chromium (`chromiumSandbox: true`), porque carrega páginas de terceiros ao vivo, com os cookies do login quando há login.
- Uma repetição feita para validar um Candidate capturado nunca derruba o login: um 401 ou 403 ali conta como falha desse Candidate (o recurso pode recusar a sessão com o login em dia). Um 401 ou 403 numa chamada normal ainda o derruba.
- O arquivo aprendido é gravado com `0600` (veja [Promoção e persistência](#promoção-e-persistência)).
- Sem navegador: o motivo diz `no browser for the Hunter (<detail>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable`.

**Health** confere cada Capability de cada Source com uma pequena requisição de verdade cada. No Pinterest, nesta ordem: `search` (`poster`, 5 resultados), `get` e `related` no primeiro pin achado, `collection` num board público conhecido, e `visual_search`, que é pulado sem login. Quando todos os endpoints de uma checagem falham, o Hunter roda dentro dessa chamada, como faria em qualquer chamada. Uma checagem que responde sem refs (search, related, busca visual) aciona o Hunter ela mesma e roda mais uma vez quando a caçada deu certo. O `collection` sem refs é relatado, não caçado. A [ferramenta `health`](./tools.md#health) devolve o relatório: o que foi conferido, qual endpoint respondeu, o que foi caçado e o que foi recuperado. O Health roda localmente, só quando você o chama. Uma checagem diária no GitHub Actions é uma automação e fica fora do escopo, a menos que o dono peça.

O teste de aceitação do M4 (`test/live/hunter.test.ts`): apontar o Endpoint registry para um recurso de busca morto, rodar `health` e ver o `search` responder de novo sem nenhum passo manual. O recurso novo fica no arquivo aprendido, e uma Source nova com o Hunter desligado busca com ele.

### Ordem de abertura do navegador

O Hunter tenta nesta ordem e fica com o primeiro que abre. Ele nunca baixa um. O `BOTTICELLI_CHROME` é lido a cada abertura (`browserLaunchOrder` em `src/sources/pinterest/hunter.ts`).

1. `BOTTICELLI_CHROME`, quando definido: o caminho de um executável do Chrome ou do Chromium.
2. Um Google Chrome instalado (`channel: 'chrome'`).
3. O Chromium padrão do Playwright (a versão que o `playwright-core` fixa).
4. A versão mais nova do Chromium que já está no cache do Playwright (`PLAYWRIGHT_BROWSERS_PATH`, senão a pasta `ms-playwright` da plataforma), seja qual for a que o `playwright-core` fixa.

Toda abertura do Hunter é sem interface; a [janela de login](./login.md) usa a mesma ordem, mas abre uma janela visível. O sandbox do Chromium fica ligado nos dois casos, e a abertura passa pelo proxy quando há um. Quando nenhum abre, o motivo é `no browser for the Hunter (<detail>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable`.

## Solução de problemas / FAQ

**`PinResource: Pin not found` ou `BoardResource: Board not found`.** O pin ou o board não existe, foi apagado, ou o link tem um erro de digitação. O Pinterest diz `Board not found` também para um usuário que não existe. O endpoint funciona, então o Hunter não roda.

**A busca de repente falha com HTTP 4xx em todos os endpoints.** O Pinterest provavelmente mudou o recurso. Abra uma issue "source broken" com o texto do erro e a data. Não cole cookies.

**Eu consertei um endpoint localmente e ele sumiu.** O arquivo aprendido é `~/.config/botticelli/endpoints.json` (ou o caminho da sua variável de ambiente). Um conserto que vale para todos entra em `endpoints.default.json` por um PR.

**O Endpoint registry mantém um Candidate ruim na frente.** Apague o arquivo aprendido ou remova a entrada. Um Candidate promovido continua na frente até que um diferente seja promovido.

**Por que o `related` usou o segundo Candidate?** O primeiro falhou e o segundo respondeu. Isso é failover.

**`Network error reaching www.pinterest.com: <reason> (if pinterest.com is blocked on your network, set BOTTICELLI_PROXY)`.** O host está bloqueado ou fora do ar. O failover não se aplica. Use um proxy.
