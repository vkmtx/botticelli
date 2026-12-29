<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Configuração

> **Status:** as variáveis de ambiente e o arquivo de config do projeto `botticelli.config.json` estão prontos (M1, M3a, M3b, M4, M5). O token do Are.na está planejado.

## Em um minuto

O botticelli lê algumas variáveis de ambiente (um proxy, um timeout, uma pasta para os endpoints aprendidos, uma para o cache e uma para a Library, uma chave para o Hunter) e um arquivo opcional, `botticelli.config.json`, para os filtros padrão, o tamanho da busca e a pasta da Library. Tudo tem um padrão, então você não precisa definir nada, a menos que queira.

## Variáveis de ambiente (prontas)

| Variável | Padrão | O que faz | Definida em |
|---|---|---|---|
| `BOTTICELLI_PROXY` | nenhum | URL de proxy HTTP(S) para toda requisição ao Pinterest. Vence as variáveis padrão. O navegador sem interface do Hunter também a usa | `src/sources/pinterest/transport.ts` (`proxyFromEnv`) |
| `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy` | nenhum | Usadas quando `BOTTICELLI_PROXY` está vazia, nesta ordem | `src/sources/pinterest/transport.ts` (`proxyFromEnv`) |
| `BOTTICELLI_TIMEOUT_MS` | `20000` | Maior espera pelos headers da resposta e maior silêncio entre pedaços do corpo. Um número de 1 a 2147483647; qualquer outro valor volta ao padrão | `src/sources/pinterest/transport.ts` (`timeoutMs`) |
| `BOTTICELLI_ENDPOINTS_FILE` | `~/.config/botticelli/endpoints.json` | Onde os Candidates aprendidos são salvos e lidos | `src/sources/pinterest/registry.ts` (`defaultRegistryFile`) |
| `BOTTICELLI_CACHE_DIR` | `~/.cache/botticelli` | Raiz do cache em disco | `src/cache/disk.ts:45` |
| `BOTTICELLI_LIBRARY` | nenhum | Pasta da Library. Vence o `library` do `botticelli.config.json`. Um caminho relativo é resolvido a partir do diretório de trabalho. É a única configuração que pode apontar para fora do projeto: quem inicia o servidor é quem a define, então uma pasta em outro lugar ou um symlink ali é aceito. Use quando o servidor pode iniciar em pastas diferentes (um worktree, uma subpasta) e as refs devem cair num lugar só | `src/server/config.ts` |
| `BOTTICELLI_FFMPEG` | `ffmpeg` no `PATH` | Caminho do binário do ffmpeg que o `frames` executa. Só o `frames` precisa do ffmpeg; todas as outras ferramentas funcionam sem ele. No Windows, é um caminho absoluto para o `ffmpeg.exe`, com a unidade ou o compartilhamento de rede, ou um nome simples a procurar no `PATH`; um caminho relativo, ou sem a unidade (`\tools\ffmpeg.exe`), é recusado. Lá a busca aceita só arquivos `.exe`, nas pastas que o `PATH` traz com o caminho completo, e nunca na pasta em que o servidor roda. Lida a cada chamada | `src/video/ffmpeg.ts`, `src/video/lookup.ts` |
| `BOTTICELLI_PINTEREST_COOKIE_FILE` | nenhum (o arquivo de cookie padrão) | Caminho de um arquivo de cookie (um `cookies.txt` Netscape ou uma linha de cabeçalho `Cookie`), `chmod 600`. Substitui o arquivo de cookie padrão (`~/.config/botticelli/pinterest.cookie`, ou `%APPDATA%\botticelli\pinterest.cookie` no Windows), cuja presença já liga sozinha o [login](./login.md) opcional do Pinterest. Lida na primeira chamada ao Pinterest, e de novo quando o arquivo muda. Um arquivo recusado faz toda chamada ao Pinterest falhar, a menos que um login anterior ainda funcione. O `logout` nunca apaga este arquivo | `src/sources/pinterest/pinterest.ts` (`createPinterestSource`) |
| `BOTTICELLI_HUNTER` | ligado | `off` desliga o [Hunter](./resilience.md#hunter-e-health): nenhum navegador abre, nem quando todos os Candidates falham nem durante o `health`, e o erro original volta. Qualquer outro valor o deixa ligado. Lida a cada caçada | `src/sources/pinterest/pinterest.ts` (`huntOnce`) |
| `BOTTICELLI_CHROME` | nenhum | Caminho de um executável do Chrome ou do Chromium para o Hunter e para a janela de login. Tentado primeiro, antes do resto da [ordem de abertura do navegador](./resilience.md#ordem-de-abertura-do-navegador). Lido a cada abertura | `src/sources/pinterest/hunter.ts` (`browserLaunchOrder`) |

Um valor vazio conta como não definido em todas elas. Nos padrões acima, `~` é a pasta pessoal do usuário que roda o processo. Um `~` que você escreve num valor não é expandido: no `env` de um cliente MCP, onde nenhum shell roda, escreva o caminho absoluto.

Exemplo:

```sh
BOTTICELLI_PROXY=http://127.0.0.1:8080 \
BOTTICELLI_TIMEOUT_MS=40000 \
BOTTICELLI_CACHE_DIR=/tmp/botticelli-cache \
npm run test:live
```

## Arquivo de configuração do projeto: `botticelli.config.json`

O servidor procura `botticelli.config.json` na pasta onde ele inicia (o diretório de trabalho). Com `claude mcp add -s project`, essa é a pasta do projeto. Se o arquivo não existe, valem todos os padrões. O arquivo é lido uma vez, quando o servidor inicia, então reinicie o servidor depois de mudá-lo.

```json
{
  "library": "./refs",
  "filters": {
    "minWidth": 600,
    "orientation": "portrait",
    "excludeLowRes": true,
    "media": "image",
    "blockDomains": ["etsy.com", "shutterstock.com"]
  },
  "search": { "limit": 24 }
}
```

| Chave | Tipo | Padrão | O que faz |
|---|---|---|---|
| `library` | string, não vazia | `<cwd>/refs` | Pasta da Library. Um caminho relativo é resolvido a partir do diretório de trabalho. Precisa ficar dentro do diretório de trabalho, symlinks incluídos; para uma pasta em outro lugar use `BOTTICELLI_LIBRARY` |
| `filters.minWidth` | inteiro maior que 0 | nenhum | Descarta Refs mais estreitas que isto |
| `filters.orientation` | `any`, `portrait`, `landscape`, `square` | `any` | Mantém uma orientação |
| `filters.excludeLowRes` | booleano | `true` | Descarta Refs que a Source marca como baixa resolução |
| `filters.media` | `any`, `image`, `video` | `any` | Mantém um tipo de mídia. Também é enviado à Source junto com a busca |
| `filters.blockDomains` | string[] | a lista embutida de lojas e sites de banco de imagens | Substitui essa lista |
| `search.limit` | inteiro de 1 a 100 | `24` | Quantas Refs `search`, `related` e `collection` devolvem quando a chamada não traz `limit`. Os padrões do próprio adapter do Pinterest (20, e 25 para um board) só valem quando você o chama pelo código ([Fontes](./sources.md#de-onde-vêm-os-padrões)) |

Estes são padrões. Os filtros passados em uma chamada de `search` vencem o arquivo. Veja [Ferramentas](./tools.md#search).

O arquivo é estrito. Uma chave desconhecida, em qualquer nível, é um erro. É de propósito: um cookie ou um token não tem lugar nele ([Login](./login.md) usa um arquivo de cookie separado). Um arquivo inválido faz o servidor parar na partida. A mensagem nomeia o arquivo e o caminho da chave (`(root)` para uma chave no nível de cima) e nunca repete o seu valor:

```text
[botticelli] botticelli.config.json: filters.minWidth: Too small: expected number to be >0
[botticelli] botticelli.config.json: (root): Unrecognized key: "cookie"
```

Este arquivo fica na pasta do projeto, então um repositório clonado pode trazê-lo. Por isso o `library` precisa ficar dentro do diretório de trabalho: um caminho absoluto em outro lugar, um caminho com `../`, ou uma pasta que é um symlink para fora dele (ou que fica sob um) faz o `save`, o `remove`, o `moodboard` e o `library` do servidor MCP se recusarem a rodar. Tudo o que as ferramentas escrevem continua dentro da pasta da Library de qualquer forma. Para manter a Library fora do projeto (por exemplo, `../shared-refs`), defina `BOTTICELLI_LIBRARY` no ambiente do servidor: ele vence o `library` e pode apontar para qualquer lugar, symlink incluído, porque só quem inicia o servidor o define. Se você não definir nenhum dos dois, `save`, `remove`, `moodboard` e `library` também se recusam quando a pasta padrão `refs/` é, ela mesma, um symlink.

## Opções no código (prontas)

Elas não são variáveis de ambiente. São argumentos das funções, para scripts e testes.

| Opção | Onde | Padrão |
|---|---|---|
| `registryFile` | `createPinterestSource({ registryFile })` | `BOTTICELLI_ENDPOINTS_FILE`, depois o caminho acima |
| `locale` | `createPinterestSource({ locale })` | `en-US`. Enviado como `Accept-Language` |
| `transport` | `createPinterestSource({ transport })` | `fetch` do undici, pelo proxy se houver um |
| `endpoints` | `createPinterestSource({ endpoints })` | `endpoints.default.json`. Os Candidates embutidos; os testes apontam uma Capability para um recurso morto. O Hunter continua abrindo a página do padrão embutido de verdade |
| `launchBrowser` | `createPinterestSource({ launchBrowser })` | um navegador sem interface na [ordem de abertura do navegador](./resilience.md#ordem-de-abertura-do-navegador), mas só quando nenhum `transport` é passado. Com um `transport` injetado e sem `launchBrowser` não há Hunter, então um teste nunca abre um navegador de verdade no site ao vivo |
| `dir`, `maxBytes`, `now` | `createDiskCache({ … })` | a variável de ambiente ou `~/.cache/botticelli`, 200 MB, `Date.now` |
| `maxBytes` | `saveRef({ … })` | 30 MB |
| `configured` | `libraryRoot({ cwd, configured })` | `<cwd>/refs`. O servidor passa o `BOTTICELLI_LIBRARY` quando definido, senão o `library` do arquivo de config |

## Planejado

> **Status:** planejado. Os nomes podem mudar.

| Configuração | De onde vem | Notas |
|---|---|---|
| Variável do token do Are.na | ambiente | `BOTTICELLI_ARENA_TOKEN` é a proposta da issue #7. M6 |

## Solução de problemas / FAQ

**Defini `BOTTICELLI_TIMEOUT_MS=0` e nada mudou.** Zero, números negativos e valores que não são número voltam para 20000.

**Qual proxy vence?** `BOTTICELLI_PROXY`, depois `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy`.

**Onde fica o meu arquivo de configuração?** `botticelli.config.json`, na pasta onde o servidor inicia. Ele é opcional. O servidor não procura nas pastas acima.

**Mudei o arquivo e nada aconteceu.** O servidor lê o arquivo na partida. Reinicie o servidor.

**O servidor sai com `[botticelli] botticelli.config.json: …`.** O arquivo tem JSON inválido, uma chave desconhecida ou um valor fora do intervalo. A mensagem nomeia a chave. Corrija e inicie de novo.

**Posso mudar a pasta da Library?** Pode. Defina `library` em `botticelli.config.json` para uma pasta dentro do projeto, ou `BOTTICELLI_LIBRARY` no ambiente do servidor para qualquer pasta (vence o arquivo). O padrão é `refs/` no diretório de trabalho.

**O `save` diz que minha Library está `outside the project folder`.** O `library` do `botticelli.config.json` sai do diretório de trabalho, direto ou por um symlink. Mova-o para dentro do projeto, ou defina `BOTTICELLI_LIBRARY` com essa pasta.

**A pasta do cache cresce sem limite?** Não. Ela guarda no máximo 200 MB e apaga as entradas mais antigas.
