<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Solução de problemas

> **Status:** pronto (M3b, #4). Cobre o que está pronto até o M3b. Um índice de todas as mensagens que um usuário pode ver vindas do servidor, da Source Pinterest e da Library, extraído de `src/server/`, `src/sources/pinterest/` e `src/library/` em 2026-12-02. As partes entre `<angle brackets>` mudam de chamada para chamada. As mensagens ficam em inglês, exatamente como aparecem, para você conseguir buscá-las.

## Em um minuto

Uma chamada de ferramenta que falha volta com `isError` definido e uma única mensagem, sem stack trace e sem headers. Encontre a mensagem nas tabelas abaixo. Uma mensagem que começa com `[botticelli]` é escrita no stderr pelo próprio servidor, na partida ou em segundo plano. Os problemas de configuração vêm primeiro.

## Problemas de configuração

### O agente não lista o botticelli

1. Rode `command -v botticelli` (`where botticelli` no Windows). Se nada for impresso, a instalação falhou ou a sua pasta global do npm não está no PATH (`npm prefix -g`). Veja [Instalação](./install.md#a-partir-da-release).
2. Confira a entrada nas configurações do seu cliente. O comando é `botticelli`, sem argumentos. Cada cliente tem o seu arquivo e o seu nome de chave ([Instalação](./install.md)).
3. Reinicie o cliente por completo. Claude Desktop, Cursor e Windsurf só leem o arquivo na partida.
4. Apps de desktop podem não compartilhar o PATH do seu terminal. Coloque o caminho completo de `botticelli` em `command`.
5. Se for um clone, confira se `npm run build` gerou `dist/server/index.js`.
6. Rode `botticelli` em um terminal. Um erro de partida aparece como `[botticelli] <message>` (veja a primeira tabela).

### npm EALLOWREMOTE

O npm 12 se recusa a instalar um tarball direto de uma URL. Baixe o arquivo primeiro e depois instale o arquivo local:

```sh
curl -fLO https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz
npm install -g ./botticelli-0.6.0.tgz
```

A flag `--allow-remote=all` também funciona, mas um arquivo local é mais seguro e funciona no npm 10, 11 e 12.

### curl no Windows

Use o downloader do próprio PowerShell, ou salve o arquivo pela página da release no navegador:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz -OutFile botticelli-0.6.0.tgz
npm install -g ./botticelli-0.6.0.tgz
```

### Nenhum resultado ou tudo filtrado

Uma busca que não traz nenhuma Ref não é um erro. Leia `dropped` no resultado: cada entrada tem um `reason` e um `count`.

| `reason` | Como resolver |
|---|---|
| `blocked domain: <domain>` | O site está na lista de lojas e bancos de imagens. Defina `filters.blockDomains` com a sua própria lista |
| `min-width: under <min>` | Diminua `minWidth`, ou remova |
| `orientation: <actual> is not <wanted>` | Use `any`, ou outra orientação |
| `media: <kind>, wanted <media>` | Defina `media` como `any` |
| `low-res` | Defina `excludeLowRes` como `false` |
| `thumbnail: <error>` | Não foi possível baixar ou decodificar a imagem. Veja a tabela Imagens |
| `repost of #<n>` | A mesma imagem já aparece no resultado |

A Source lê até 12 páginas para completar o `limit`, mas um filtro muito apertado ainda pode deixar poucas Refs. Passe `next` como `cursor` ou afrouxe os filtros. `search`, `related`, `collection` e `visual_search` aceitam `filters`, que vencem a configuração nesta chamada. Os filtros também podem vir do `botticelli.config.json` ([Configuration](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson)).

### Uma Ref de search não funciona em related

Só sem login. O Pinterest sem login não dá pin id aos resultados de busca, de board e de related. Os Handles deles funcionam em `look`, `save`, `palette` e `get` (que responde com o que a busca achou). `related` e `visual_search` os recusam antes de qualquer requisição: `<handle> has no page of its own to look up. Log in with the login tool (source "pinterest") and search again: refs found logged in can be looked up. The collection it is in opens with the collection tool: <url>` (a última frase só quando a Ref diz qual é o board; abra esse board com `collection`). Se você já está com login, por exemplo com uma Ref salva sem login, a mensagem diz `Search again, or pass a page link` no lugar. Com um [login](./login.md), os resultados de busca trazem pin ids reais e esse erro some. Sem login, cole um link de pin de verdade (`https://www.pinterest.com/pin/<id>/`), um link `pin.it` ou o id numérico. Depois de um `get` em um pin, o Handle `stable` dele funciona em `related` durante a sessão ([Tools](./tools.md#o-que-você-pode-passar-como-ref)).

### Erros de rede

`Network error reaching <host>` significa que o host não pode ser alcançado. Nenhum outro endpoint é tentado. Confira a sua conexão e depois defina `BOTTICELLI_PROXY` (ou `HTTPS_PROXY`) se o Pinterest estiver bloqueado. Para conexões lentas, aumente `BOTTICELLI_TIMEOUT_MS` (padrão 20000). Veja [Configuration](./configuration.md#variáveis-de-ambiente-prontas).

### O Pinterest mudou alguma coisa

Sinais: `Pinterest search failed on every known endpoint` com o mesmo status HTTP (403 ou 404) em cada endpoint. O botticelli tenta todas as formas conhecidas de chamar o Pinterest e promove a que funciona. Quando todas falham, o [Hunter](./resilience.md#hunter-e-health) abre o site de verdade num Chrome sem interface, uma vez por Capability por processo, e aprende o recurso que ele usa agora. A mensagem termina com `; Hunter: <motivo>` quando isso também falhou. Rode a ferramenta `health` para conferir todas as Capabilities de uma vez. Quando o Hunter não conseguiu consertar, o Pinterest provavelmente mudou mais que um nome. Espere e tente mais uma vez, depois abra uma issue "source broken" com a mensagem e a data. Não cole cookies. Uma correção aprendida fica em `~/.config/botticelli/endpoints.json`. Veja [Resilience](./resilience.md).

## Mensagens de inicialização (stderr)

| Mensagem | Causa | Como resolver |
|---|---|---|
| `[botticelli] botticelli.config.json: cannot read (<code>)` | O arquivo existe, mas não pode ser lido (`EACCES`, `EISDIR`) | Corrija as permissões dele |
| `[botticelli] botticelli.config.json: invalid JSON at line <L>, column <C>` | O arquivo não é um JSON válido | Corrija a sintaxe naquele ponto |
| `[botticelli] botticelli.config.json: <key path>: <reason>` | Um valor está fora do intervalo ou a chave é desconhecida. `(root)` indica uma chave de nível superior. Exemplos: `filters.minWidth: Too small: expected number to be >0`, `(root): Unrecognized key: "cookie"` | Corrija ou remova a chave. O seu valor nunca é repetido na mensagem |
| `[botticelli] startup failed` | Um erro de partida sem mensagem | Rode `botticelli` em um terminal e reporte |

Link: [Configuration](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson).

## Mensagens das ferramentas

### Entradas e Handles

| Mensagem | Causa | Como resolver |
|---|---|---|
| `#<n> is not in the last result (it has <k> ref[s])` | `#n` está além do último resultado numerado, ou ainda não houve nenhuma busca | Use um número do último resultado, ou um Handle stable |
| `<handle> is not a handle from this session` | Um Handle `p:xxxx` que a sessão nunca viu (Handles não sobrevivem a uma reinicialização) | Busque de novo, ou passe a URL de um pin |
| `cannot give <source> ref a unique handle` | Uma colisão de hash em uma sessão. Na prática, nunca acontece | Comece uma nova sessão |
| `Unknown source "<id>"` | `sources` nomeia uma Source desconhecida | Use `pinterest`, ou deixe `sources` de fora |
| `No source supports search` / `No source is configured` | O servidor não tem Source para a chamada | Reinstale |
| `MCP error -32602: Input validation error: Invalid arguments for tool <tool>: <reason> at <param>` | Um param está faltando, fora do intervalo ou com o tipo errado | Corrija o param ([Tools](./tools.md)) |
| `MCP error -32602: Input validation error: Invalid arguments for tool <tool>: Unrecognized key: "<name>"` | A ferramenta não tem parâmetro com esse nome, por exemplo `orientation` no nível de cima do `search` em vez de dentro de `filters` | Remova, ou leve para onde o [Tools](./tools.md) o lista |
| `` Not a cursor from this source. Pass `next` back unchanged. `` | O `cursor` foi editado, ou é de outra chamada | Passe o `next` da mesma query, sem alterar |
| `A search needs a query` | A query está vazia (o schema normalmente impede isso antes) | Informe uma query |

### Pins, boards e links

| Mensagem | Causa | Como resolver |
|---|---|---|
| `"<input>" is not a pin. Pass a numeric pin id, a pinterest.com/pin/<id>/ link or a pin.it short link.` | A entrada não é um endereço de pin | Passe a URL ou o id de um pin |
| `<handle> has no page of its own to look up. Log in with the login tool (source "pinterest") and search again: refs found logged in can be looked up. The collection it is in opens with the collection tool: <url>` | `related` ou `visual_search` recebeu um Handle sem pin id (um resultado sem login) | Chame `login` e busque de novo, abra o board com `collection`, ou passe um link de pin |
| `<url> is not a pin. …` | A URL é de um board ou de um perfil | Use `collection` para boards |
| `"<input>" is not a board. Pass https://www.pinterest.com/<user>/<board>/ or <user>/<board>.` | A entrada de `collection` não é um board | Passe a URL do board |
| `pinterest cannot get: this id (e1_…) comes from a logged-out search and is anonymous, so Pinterest cannot look it up again. Use a pin link or the numeric pin id` | Um id `e1_…` ou uma URL `/pin/e1_…/` (`related` diz `cannot related`) | Use um link de pin de verdade |
| `The short link <url> did not lead to a pin` | Um link `pin.it` morto, ou que termina em um board | Use a URL do pin |
| `The short link <url> must use https` | Um link `pin.it` com `http` | Use `https` |
| `The short link <url> redirects to a non-https address` | O redirecionamento saiu do https | Use a URL do pin |
| `The short link <url> redirects away from Pinterest (to <host>)` | O link aponta para outro site | Use a URL do pin |
| `Pinterest pin failed on every known endpoint: PinResource: Pin not found.` | Esse pin não existe (apagado ou id errado) | Confira o link |
| `Pinterest board_info failed on every known endpoint: BoardResource: Board not found.` | O board não existe ou é privado | Confira a URL. Boards privados com login não foram testados |

### Respostas do Pinterest

| Mensagem | Causa | Como resolver |
|---|---|---|
| `Pinterest <capability> failed on every known endpoint: <Resource>: <reason>` | Todas as formas de chamar o Pinterest falharam. `<reason>` é a mensagem do próprio Pinterest ou `HTTP <status>`. Com um cursor, aparece `on the endpoint that issued the cursor` | Tente de novo. Se tudo mostrar 403 ou 404, veja [O Pinterest mudou alguma coisa](#o-pinterest-mudou-alguma-coisa) |
| `Pinterest <capability>: no endpoint is registered` | A tabela de endpoints que vem com o botticelli não tem entrada para essa chamada (problema de build ou de empacotamento) | Reinstale o botticelli. Se continuar, abra uma issue de source-broken |
| `<Resource>: answered with a non-JSON body` / `…: the answer has no resource_response` | O Pinterest enviou uma página, não dados. Costuma ser um bloqueio ou uma mudança | Tente mais tarde e depois reporte |
| `PinResource: the answer holds no pin` / `BoardResource: the answer holds no board` | A resposta veio em um formato inesperado | Confira o link e depois reporte |
| `Network error reaching <host>: <detail>` | DNS, TCP, TLS ou timeout. Os detalhes incluem `no response within <ms> ms`, `no data for <ms> ms while reading the body` | Veja [Erros de rede](#erros-de-rede) |
| `…; Hunter: no browser for the Hunter (<detail>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable` | Todos os endpoints falharam e o Hunter não conseguiu abrir nenhum Chrome nem Chromium ([ordem de abertura](./resilience.md#ordem-de-abertura-do-navegador)) | Instale o Google Chrome, rode `npx playwright install chromium` ou defina `BOTTICELLI_CHROME` com o executável, e reinicie o agente. `BOTTICELLI_HUNTER=off` para a tentativa |
| `…; Hunter: the site used no resource that answers <capability>: <names, or none seen>` | O Hunter abriu o site, mas nada do que viu respondeu à chamada | Abra uma issue "source broken" com a mensagem e a data. Não cole cookies |
| `…; Hunter: the Hunter timed out after 30 s` | O site estava lento demais ou bloqueou o navegador sem interface | Tente de novo depois de reiniciar (uma caçada por processo), depois relate |
| `…; Hunter's <Resource>: <reason>` | O Hunter aprendeu um recurso, mas a chamada que o usou falhou | Tente de novo. Se continuar falhando, relate |

Link: [Resilience](./resilience.md), [Sources](./sources.md#solução-de-problemas--faq).

### Login e arquivo de cookie

Estas vêm do [login](./login.md) opcional. Um arquivo de cookie que está definido mas é recusado faz toda chamada ao Pinterest falhar, não só o `visual_search`. O botticelli não volta ao modo anônimo por conta própria.

| Mensagem | Causa | Como resolver |
|---|---|---|
| `pinterest cannot visualSearch: it needs a Pinterest login. Put a cookie file of a logged-in pinterest.com session at <path>, or set BOTTICELLI_PINTEREST_COOKIE_FILE to one. Or run …` | `visual_search` sem login configurado | Coloque um arquivo de cookie no caminho padrão, ou defina `BOTTICELLI_PINTEREST_COOKIE_FILE` ([Login](./login.md)) |
| `pinterest cannot visualSearch: the Pinterest login in BOTTICELLI_PINTEREST_COOKIE_FILE was refused (expired or logged out). Create the file again` | O Pinterest respondeu 401 ou 403 à sessão | Crie o arquivo de novo e reinicie o agente. Não clique em Sair naquela janela |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which does not exist` | O caminho está errado | Use um caminho absoluto até o arquivo. O `~` não é expandido no JSON |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which cannot be opened (<code>)` | O arquivo existe mas a abertura falhou, por exemplo `EACCES` | Corrija as permissões |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which is not a file` | O caminho é uma pasta ou outro tipo de entrada | Aponte para o arquivo |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which can be read by other users. Run: chmod 600 <path>` | O grupo ou outros usuários conseguem ler (macOS e Linux) | Rode o `chmod` indicado |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which is larger than 64 KB` | O arquivo é grande demais para ser um arquivo de cookie | Guarde só os cookies do `pinterest.com` |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which has no live _pinterest_sess cookie. Export the cookies of a logged-in pinterest.com again` | Os cookies são de uma página sem login, de outro site, ou expiraram | Faça login e copie os cookies de novo |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which cannot be read (<code>)` | A leitura falhou depois da abertura | Confira o arquivo e o disco |

### Imagens

Aparecem nos resultados de `look`, `palette` e `save`, e em `dropped` como `thumbnail: <message>`.

| Mensagem | Causa | Como resolver |
|---|---|---|
| `<url> is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` | Uma URL em outro host, ou `http` | Use uma URL de pin ou um link `i.pinimg.com` |
| `"<input>" is not a URL` | Não é uma URL | Confira a entrada |
| `<url> answered HTTP <status>` | A CDN não tem esse arquivo (um caminho inventado dá 403) | Confira a URL |
| `<url> answered with <type>, not an image` | A CDN enviou uma página, não uma imagem | Tente de novo, ou use outro tamanho |
| `<url> is over the <n> MB limit` | Um arquivo acima de 30 MB (imagens) | Escolha outra Ref |
| `Unsupported image type "<mime>": only JPEG and PNG are decoded locally` | A thumbnail estava em outro formato | Reporte com a URL |
| `Not a valid PNG: …`, `Refusing PNG with …`, `Refusing interlaced PNG: …` | Um PNG danificado ou inseguro | Pule a Ref |
| `Refusing JPEG whose scans go over the image more than 64 times` | Cada scan percorre a imagem uma vez por componente de cor que cita. Um JPEG progressivo comum soma cerca de 15. Tantas vezes deixariam o servidor ocupado por muito tempo | Pule a Ref |
| `Refusing JPEG with a scan past the 64 coefficients of a block`, `Refusing JPEG that ends inside a scan header`, `Refusing JPEG with too many scan headers`, `Refusing JPEG whose frame headers ask for more than any image needs` ou `unexpected marker: ffd9` | O arquivo está danificado, foi cortado ou foi feito para deixar o servidor ocupado | Pule a Ref |
| `Image is <w>×<h>; refusing to decode anything over 4096×4096` | Uma imagem grande demais para decodificar com segurança | Pule a Ref |

### Vídeo

Aparecem quando o `frames` falha. Todas as outras ferramentas funcionam sem o ffmpeg.

| Mensagem | Causa | Como resolver |
|---|---|---|
| `#2 is not a video: it has no video to show frames of` | A Ref é uma imagem | Busque com `filters.media: "video"` para obter vídeos |
| `<source> cannot fetch videos, so frames is not available for its refs` | A Source não tem download de vídeo | Use uma Ref de uma Source que tenha (o Pinterest tem) |
| `ffmpeg is needed for frames but "ffmpeg" could not be started. Install it (macOS: brew install ffmpeg; other systems: https://ffmpeg.org/download.html) or set BOTTICELLI_FFMPEG to the path of the ffmpeg binary. Every other tool works without it` | O ffmpeg não está instalado, ou `BOTTICELLI_FFMPEG` aponta para o nada | Instale o ffmpeg, ou defina `BOTTICELLI_FFMPEG` com o caminho do binário |
| `ffmpeg failed: …` | O ffmpeg não conseguiu ler o arquivo. A mensagem termina com o motivo dele | Tente outra Ref. Se continuar falhando, reporte com a mensagem |
| `ffmpeg timed out after 30000 ms` | Um quadro levou mais de 30 segundos | Tente de novo. Uma máquina lenta ou ocupada pode causar isso |

### Library

| Mensagem | Causa | Como resolver |
|---|---|---|
| `Board name "<name>" leaves nothing usable for a folder name` | O nome não tem letras, dígitos nem símbolos que possam dar nome a uma pasta | Escolha outro nome |
| `Path <path> is outside the library (<root>)` | A pasta do Board resolve para fora da Library, por exemplo por um symlink | Use uma pasta dentro da Library |
| `Path <root> is outside the library: the default Library folder is a symlink. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | `refs/` é um symlink e nem `library` nem `BOTTICELLI_LIBRARY` estão definidos | Defina `BOTTICELLI_LIBRARY`, ou remova o symlink |
| `Path <root> is outside the project folder (<cwd>): a "library" in botticelli.config.json must stay inside the folder the server runs in, symlinks included. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | O `library` do `botticelli.config.json` sai do diretório de trabalho, direto ou por um symlink | Aponte o `library` para dentro do projeto, ou defina `BOTTICELLI_LIBRARY` com essa pasta |
| `Path <path> goes through a broken symlink` | Um symlink quebrado no caminho | Remova-o |
| `Cannot save "<mime>": not a supported image or video type` | O download não era uma imagem (`jpg`, `png`, `gif`, `webp`, `mp4`) | Confira a URL |
| `Image is <n> bytes, over the <max> byte limit` | Um arquivo acima de 30 MB | Escolha outra Ref |
| `index.json is broken, so this comes from the Sidecars on disk. …` (ou `is missing`), em `rebuilt` | Um conflito de merge ou uma edição à mão quebrou o índice, ou ele foi apagado | Nada se perdeu. O próximo `save` escreve um novo. Para manter os nomes e a ordem dos Boards, corrija o arquivo antes ([detalhes](./library-and-moodboards.md#quando-o-indexjson-falta-ou-está-quebrado)) |
| `index.json was broken and was rebuilt from the Sidecars on disk. The broken file is kept as …`, em `rebuilt` | Um `save` escreveu um índice novo | Apague a cópia quando não precisar dela |
| `Another process (pid <n> on <host>) is saving to this Library. Try again; if no other botticelli is running, delete <root>/index.lock` | Outra sessão segurou a Library por mais de 10 segundos, ou foi interrompida no meio | Tente de novo. Um lock deixado para trás é assumido em até um minuto |
| `There is no Board "<name>" in the Library. It has: …` | `library` em um Board desconhecido | Use um dos nomes que ele lista |
| `"<file>" was not written by save, so it is not removed. Delete it by hand if you do not want it` | `remove` em um arquivo cujo nome ou Sidecar não é o que o `save` escreve, ou em um symlink | Apague você mesmo |
| `… is not in the Board "<name>"` | `remove` em uma Ref que aquele Board não tem | Liste o Board com `library` e use um Handle ou nome de arquivo de lá |
| `Board "<name>" has no saved refs` | `moodboard` em um Board desconhecido ou vazio | Use o nome que você deu ao `save` |
| `<path> is a directory` | Uma pasta está onde `moodboard.html` deveria ficar | Renomeie a pasta |

Link: [Library and moodboards](./library-and-moodboards.md#confinamento-de-caminho-e-segurança).

## Mensagens em segundo plano (stderr)

| Mensagem | Significado |
|---|---|
| `[botticelli] cache: <what>: <reason>` | Uma escrita ou limpeza do cache falhou. A chamada continua funcionando |
| `[botticelli] could not save endpoint registry to <file>: <reason>` | Não foi possível salvar um endpoint aprendido. Confira as permissões da pasta |
| `[botticelli] Hunter: <capability> now uses <Resource>` | O Hunter consertou essa Capability e salvou o recurso novo |
| `[botticelli] Hunter: <capability>: <reason>` | Uma caçada falhou. Os motivos são os de [Respostas do Pinterest](#respostas-do-pinterest) |

## Ainda sem solução

Abra uma issue com a mensagem e a data. Nunca cole cookies. Uma vulnerabilidade vai para um Security Advisory privado ([SECURITY.md](../../SECURITY.md)). Mais respostas: [FAQ](./faq.md).
