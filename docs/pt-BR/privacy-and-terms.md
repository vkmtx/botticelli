<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Privacidade e termos

> **Status:** descreve o código pronto (M0 a M5, incluindo o servidor MCP, o login e o Hunter, e os canais e blocos do Are.na do M6) e as decisões do [ADR 0002](../adr/0002-scraping-and-terms.md).

## Em um minuto

O botticelli não tem vínculo com o Pinterest. Ele lê os mesmos recursos públicos da web que o site do Pinterest lê, porque a API oficial não tem busca por palavra-chave para apps de terceiros. Isso vai contra o espírito dos Termos de Serviço do Pinterest, e você precisa saber disso antes de usar a ferramenta. O Are.na é lido pela API pública dele. O servidor só envia requisições ao Pinterest, ao Are.na e aos hosts de imagem dos dois. Não há telemetria. As imagens salvas servem de referência, e cada imagem salva guarda a sua origem para você poder dar crédito a quem criou.

## Termos de Serviço

- A API oficial v5 do Pinterest não tem busca pública por palavra-chave para apps de terceiros. Ela só alcança os pins e boards do próprio usuário logado, e o acesso Standard exige a revisão do app.
- Para buscar referências, o botticelli lê os recursos JSON que o pinterest.com usa (`/resource/<Name>Resource/get/`). Eles não são uma API pública. Podem mudar ou ser bloqueados sem aviso.
- Usá-los vai contra o espírito dos Termos de Serviço do Pinterest. Este projeto aceita essa troca e diz isso abertamente. Você usa por sua conta e risco. Leia os termos atuais do Pinterest e decida.
- O botticelli mantém uma taxa de requisições modesta e descarta anúncios. Ele envia um `User-Agent` de navegador desktop e os headers que os próprios scripts do site enviam (`X-Requested-With`, `X-Pinterest-AppState`). Ele não usa navegador nem tenta se passar por uma pessoa.
- Se você fizer login, a sua conta do Pinterest pode ser restringida. Use uma conta secundária ([Login](./login.md)).
- O Are.na tem uma API pública, e o botticelli usa só ela. Os termos dela proíbem scraping e coleta em massa, então o adapter lê no máximo 3 páginas de 50 blocos por pedido à Source, e só quando você pede ([Fontes](./sources.md#limites)).

Sem vínculo: o botticelli é um projeto open source independente. Não tem a marca do Pinterest nem a do Are.na. "Pinterest" é marca registrada do seu titular.

## Uso como referência e crédito

- As imagens baixadas servem de referência: estudo, mood boards, briefs. Elas não são suas para republicar.
- Respeite quem criou. Quando usar uma referência em um trabalho que você publica, dê crédito à origem e peça permissão onde for preciso.
- Toda imagem salva ganha um [Sidecar](./library-and-moodboards.md#campos-do-sidecar) com `pageUrl`, `sourceLink`, `sourceDomain`, `author` e `collection`. Os créditos de um Moodboard vêm dali.

## Taxa de requisições

- Não existe crawler em segundo plano. As requisições acontecem quando você ou o seu agente chama uma ferramenta ou uma função.
- Um pedido a uma Source lê no máximo 12 páginas de resultado no Pinterest e 3 no Are.na. Uma chamada de ferramenta faz um por busca, e até 2 a mais por busca para repor Reposts e miniaturas quebradas; ela para assim que um pedido volta com menos do que foi pedido. As ferramentas MCP pedem 24 Refs, a menos que a chamada ou o `search.limit` diga outra coisa ([Configuração](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson)). O adapter do Pinterest, chamado pelo código, pede 20 (25 para um board).
- Respostas 429 e 5xx são repetidas: no Pinterest duas vezes, com espera de 1 s e de 2 s, e no Are.na uma vez, depois de 1 s. Um 429 que pede uma espera maior é atendido, até 10 s.
- Hoje não há limitador global de taxa no código. Uma medição em 2026-12-02 fez 30 buscas seguidas sem login e 10 em paralelo, sem bloqueio. Isso não é garantia. Mantenha um ritmo modesto.

## O que é enviado para onde

| Para | O quê | Por quê |
|---|---|---|
| `www.pinterest.com` | O texto da busca, pin ids, caminhos de board e um pequeno objeto JSON `options`, como parâmetros de query. Headers: um `User-Agent` de navegador desktop, `Accept-Language` (`en-US` por padrão), `X-Pinterest-Source-Url` (o caminho de página que a chamada representa, como os scripts do próprio site enviam) e os cookies de sessão e o token CSRF que o próprio Pinterest emitiu durante a execução | Chamadas de recurso |
| `pin.it` e hosts do Pinterest | Um GET sem corpo, só quando você passa um link curto | Resolver o link até um pin |
| `*.pinimg.com` (HTTPS) | Um GET com `Referer: https://www.pinterest.com/` | Baixar imagens e vídeos |
| `api.are.na` | O slug de um canal ou o id de um bloco, no endereço, e um número de página. Headers: um `User-Agent` com um nome genérico de cliente (`visual-reference-mcp`). Nenhum cookie, nenhum token | Ler um canal ou bloco que você pediu |
| `images.are.na` e `d2w9rnfcy7mm78.cloudfront.net` (HTTPS) | Um GET com o mesmo `User-Agent` | Baixar imagens do Are.na |
| `www.pinterest.com` num Chrome sem interface | Só quando o [Hunter](./resilience.md#hunter-e-health) roda (todos os endpoints falharam, ou o `health` achou um quebrado; no máximo uma vez por Capability por processo). Ele abre uma página montada a partir da sua busca, pin ou board, como um visitante faria, e a página carrega o que ela normalmente carrega. Com login, os cookies do login vão junto, só para `.pinterest.com`. `BOTTICELLI_HUNTER=off` o impede | Achar o recurso que o site usa agora |
| O seu proxy, se você definir um | Tudo o que está acima, o navegador do Hunter incluído | A política da sua rede |

Nada além disso. O servidor MCP só busca no Pinterest, no Are.na e nos hosts de imagem dos dois. A página do Hunter pode carregar mais que isso, como o site de verdade faz em qualquer navegador. Uma busca com o seu texto vai para o Pinterest. Ela não vai para nenhum outro serviço.

Uma requisição não é feita pelo botticelli. Uma página de [Moodboard](./library-and-moodboards.md#moodboards) pede ao Google Fonts duas fontes (Cinzel e EB Garamond). Quem faz essa requisição é o seu navegador, quando você abre a página. O servidor não faz, e a página usa Georgia se a requisição for bloqueada.

## O que é guardado, e onde

| O quê | Onde | Notas |
|---|---|---|
| Refs salvas, Sidecars e páginas de Moodboard | A Library, `refs/` por padrão | Seus arquivos |
| Configurações do projeto | `botticelli.config.json` na pasta onde o servidor inicia | Opcional. Sem segredos |
| Endpoints aprendidos | `~/.config/botticelli/endpoints.json` | Nomes de recurso e opções. Sem dados pessoais |
| Cache | `~/.cache/botticelli` | Pastas `0700`, arquivos `0600`. Pode apagar sem medo |
| Cookies de sessão do Pinterest | Só na memória | Um jar para a execução. Nunca escrito em disco |
| Logs | stderr | Mensagens curtas. Valores de cookie nunca aparecem, também para o cookie de login (os testes conferem) |

## Telemetria

Nenhuma. O código-fonte não tem analytics, nem relatório de falhas, nem chamada a qualquer host além dos que estão na tabela acima. Você pode conferir: procure URLs e `fetch` em `src/`. O servidor MCP fala com o cliente por stdio e não abre porta de rede. A única requisição de terceiros em todo o projeto é a das fontes que uma página de Moodboard faz no seu navegador (veja acima).

## Reportar um problema

- Uma vulnerabilidade: use um Security Advisory privado, veja [SECURITY.md](../../SECURITY.md).
- Um pedido de remoção do Pinterest ou uma dúvida sobre estes termos: abra uma issue ou fale com o mantenedor, @vkmtx.

## Solução de problemas / FAQ

**Posso usar as imagens no meu produto?** Do jeito que estão, não. Elas são referências. Peça a quem criou.

**O Pinterest vai me banir?** O uso anônimo não causou bloqueio nos testes. Uma sessão com login pode restringir a conta. É por isso que o login é opcional.

**O botticelli envia as minhas buscas para alguém além do Pinterest?** Não.

**Ele guarda a minha senha do Pinterest?** Não. Ele nunca pede uma.
