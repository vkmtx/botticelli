<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Resiliência

![TAB. III — Resilientia](../assets/plates/tab-iii-resilientia.jpg)

> **Status:** o Endpoint registry, o failover, a extração por formato e os timeouts estão prontos (M1). O Hunter e a ferramenta `health` estão planejados (M4, #5).

## Em um minuto

O Pinterest não tem API pública de busca, e os recursos web que ele serve mudam sem aviso. O botticelli se prepara para isso. Cada Capability tem uma lista ordenada de jeitos de chamá-la (Candidates). Quando o primeiro falha, o próximo é tentado, e o que funcionou fica guardado em disco. Os pins são encontrados pelo formato, não por um caminho fixo, então pequenas mudanças no JSON não quebram a leitura. Quando todos os Candidates falham, um Hunter (planejado) vai olhar como o site de verdade faz hoje.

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
- Quando um Candidate funciona depois que um anterior falhou na mesma chamada, ele é promovido: vai para a frente e o Endpoint registry é escrito em disco.
- Arquivo: `BOTTICELLI_ENDPOINTS_FILE`, senão `~/.config/botticelli/endpoints.json`. A pasta é criada se não existir.
- O arquivo é um objeto JSON do nome da Capability para uma lista de Candidates. Entradas com formato ruim são ignoradas. Um arquivo ilegível conta como vazio.
- O arquivo é lido uma vez, quando a Source Pinterest é criada. Um processo em execução não o lê de novo.
- `promote` nunca lança erro. Se não conseguir escrever, imprime `[botticelli] could not save endpoint registry to <file>: <reason>` no stderr e segue em frente.

Para consertar um endpoint quebrado por conta própria, adicione um Candidate. Veja [CONTRIBUTING.md](../../CONTRIBUTING.md#fixing-a-broken-endpoint).

## Regras de failover

Estas regras estão em `call()` em `src/sources/pinterest/pinterest.ts` e são testadas em `test/pinterest/failover.test.ts`.

1. **Erros de rede nunca fazem failover.** Um `NetworkError` (DNS, TCP, TLS, timeout, um corpo travado ou cortado) encerra a chamada na hora. Outro endpoint não conserta a sua conexão.
2. **Só um `SourceError` faz failover.** Isso é um status de erro HTTP, um erro no nível do recurso dentro do JSON, ou um corpo que não é JSON.
3. **Só a primeira página faz failover.** Um bookmark pertence ao recurso que o emitiu. Uma chamada com bookmark tenta só o primeiro Candidate.
4. **Um cursor prende a chamada ao primeiro Candidate.** Um cursor sem bookmark (`{skip: N}`) conta Refs da página do primeiro Candidate, então outro Candidate daria uma lista diferente. Com qualquer cursor, só o primeiro Candidate é tentado.
5. **A promoção precisa de uma falha antes.** Sucesso no primeiro Candidate não muda nada.
6. **O erro diz o que foi tentado.** Ele aparece como `Pinterest <capability> failed on every known endpoint: <each message>`, ou `…on the endpoint that issued the cursor: …` nas regras 3 e 4. Ele traz o último status HTTP.

Antes do failover, o transporte tenta de novo respostas `429` e `5xx` duas vezes, esperando 1 s e depois 2 s. Downloads de imagem e vídeo tentam de novo uma vez.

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
- Uma chamada lê no máximo 12 páginas.

## Timeouts

| O quê | Valor |
|---|---|
| Espera pelos cabeçalhos da resposta | 20 000 ms, ou `BOTTICELLI_TIMEOUT_MS` |
| Silêncio entre blocos do corpo | O mesmo valor. Um download longo não tem problema enquanto os bytes continuam chegando |
| Falha | Um `NetworkError` que diz o host. Ele menciona `BOTTICELLI_PROXY` quando nenhum proxy está definido |

Defina `BOTTICELLI_TIMEOUT_MS` com um número positivo. Zero ou algo que não seja número volta ao padrão. Um valor negativo não é recusado hoje.

## Hunter e health (planejado, M4)

> **Status:** planejado (M4, #5). Nada disto existe em `src/` ainda.

**O Hunter** roda quando todos os Candidates de uma Capability falham.

1. Ele abre o Chromium sem interface com `playwright-core`, usando um Chrome instalado (`channel: 'chrome'`) ou o cache do Playwright. Ele nunca baixa um navegador na instalação ([ADR 0003](../adr/0003-no-native-deps.md)). O `playwright-core` é uma dependência opcional.
2. Ele carrega a página equivalente do site de verdade.
3. Ele captura as respostas `/resource/*/get/` que contêm `pinimg`.
4. Ele extrai `resource`, `X-Pinterest-PWS-Handler`, `source_url` e `options`, e troca os valores conhecidos (`pin`, `query`, `board_id`) por placeholders.
5. Ele repete a chamada sem o navegador para validá-la.
6. Se funcionar, ele promove o Candidate no Endpoint registry.
7. Timeout: 30 segundos.

**Health** confere cada Capability de cada Source. Uma falha dispara o Hunter. A ferramenta `health` devolve o que foi conferido e o que foi recuperado. O Health roda localmente. Uma checagem diária no GitHub Actions é uma automação e fica fora do escopo, a menos que o dono peça.

O teste de aceitação planejado para o M4: apontar o Endpoint registry para um endpoint morto, rodar `health` e ver o `search` responder de novo sem nenhum passo manual.

## Solução de problemas / FAQ

**A busca de repente falha com HTTP 4xx em todos os endpoints.** O Pinterest provavelmente mudou o recurso. Abra uma issue "source broken" com o texto do erro e a data. Não cole cookies.

**Eu consertei um endpoint localmente e ele sumiu.** O arquivo aprendido é `~/.config/botticelli/endpoints.json` (ou o caminho da sua variável de ambiente). Um conserto que vale para todos entra em `endpoints.default.json` por um PR.

**O Endpoint registry mantém um Candidate ruim na frente.** Apague o arquivo aprendido ou remova a entrada. Um Candidate promovido continua na frente até que um diferente seja promovido.

**Por que o `related` usou o segundo Candidate?** O primeiro falhou e o segundo respondeu. Isso é failover.

**`Network error reaching www.pinterest.com: <reason> (if pinterest.com is blocked on your network, set BOTTICELLI_PROXY)`.** O host está bloqueado ou fora do ar. O failover não se aplica. Use um proxy.
