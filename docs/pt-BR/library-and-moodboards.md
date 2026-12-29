<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Biblioteca e moodboards

![TAB. IV — Thesaurus](../assets/plates/tab-iv-thesaurus.jpg)

> **Status:** o armazenamento da Library, o cache em disco, a página de Moodboard e as ferramentas `save`, `remove`, `moodboard` e `library` estão prontos (M3a, M3b). Os exemplos foram capturados do servidor de verdade em 2026-12-02.

## Em um minuto

A Library é uma pasta de Refs salvas. Cada Board é uma subpasta. Toda imagem salva fica ao lado de um Sidecar JSON que registra de onde ela veio, para você dar o crédito ao criador depois. Um `index.json` lista os Boards. A ferramenta `remove` tira uma Ref de lá. Salvar é seguro por desenho: nada é escrito fora da Library, nada é sobrescrito e um save que parou no meio é desfeito. Um cache separado em disco guarda páginas de busca e miniaturas, e não faz parte da sua Library.

## Estrutura em disco

Por padrão, a Library é `refs/` na pasta de trabalho atual (`libraryRoot` resolve `<cwd>/refs`). A chave `library` no `botticelli.config.json` define outra pasta dentro do diretório de trabalho ([Configuração](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson)), e `BOTTICELLI_LIBRARY` no ambiente do servidor vence as duas e pode apontar para qualquer lugar ([Configuração](./configuration.md#variáveis-de-ambiente-prontas)).

```text
refs/
  index.json
  warm-light/
    01_1128714725389331478.jpg
    01_1128714725389331478.jpg.json
    02_3f9a1c2b7d4e5f60.png
    02_3f9a1c2b7d4e5f60.png.json
    moodboard.html            (written by the moodboard tool)
  poster-typography/
    ...
```

Regras de nome:

- A pasta de um Board é o nome do Board como slug: sem acentos (`Ação` vira `acao`), minúsculas, só `a-z`, `0-9`, `-` e `_`, qualquer outra sequência, hífens incluídos, vira um só `-` (`Black & White` é `black-white`), no máximo 60 caracteres. Um nome com mais de 120 caracteres é recusado, e também um sem nenhuma letra, dígito ou símbolo aproveitável.
- Quando o slug perderia mais do que acentos e pontuação, ele ganha um hash curto do nome: `日本 2026` vira `2026-2309553b`, e `ポスター` vira `board-` mais o hash. O mesmo vale para um nome cortado em 60 caracteres e para um nome que o Windows reserva para dispositivos (`con`, `nul`, `com1`).
- Dois nomes diferentes nunca dividem um Board. Quando o slug é de um Board com outro nome, o Board novo também ganha o hash: depois que `Pôster` fica com `poster`, `Póster` vira `poster-` mais o hash. Maiúsculas, espaços e hífens não tornam um nome diferente. Um nome digitado sem acento abre o Board que os tem: `acao grafica` abre `Ação Gráfica`, a não ser que `acao grafica` seja um Board próprio. Isso vale também para um Board feito pela 0.5.0 e para um nome longo.
- Para abrir um Board, digite o nome ou o slug (o nome da pasta). Um Board criado pela 0.5.0 ou antes mantém a pasta: `Ação` ainda abre `a-o` em uma Library que já o tem. Nada é movido nem renomeado.
- Um arquivo é `NN_<key>.<ext>`. `NN` é o maior número que já existe naquele Board mais um, com pelo menos dois dígitos. `<key>` é a `key` da Ref limpa para `A-Z a-z 0-9 - _`, com no máximo 60 caracteres.
- A extensão vem do tipo MIME: `jpg`, `png`, `gif`, `webp` ou `mp4`. Qualquer outro tipo é recusado.
- O Sidecar é o nome do arquivo mais `.json`.

Salvar uma Ref que já está no Board (mesmos `source` e `key`) não escreve nada e devolve o arquivo que já existe. Com um `note`, só a nota no Sidecar dela muda. Se você apagou aquela imagem, ela é baixada e salva de novo.

## Campos do Sidecar

Um Sidecar de verdade, escrito pelo `save` em 2026-12-02 para um pin salvo pela URL:

```json
{
  "ref": {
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
  },
  "file": "01_1128714725389331478.jpg",
  "mimeType": "image/jpeg",
  "bytes": 19340,
  "savedAt": "2026-12-03T02:54:38.421Z",
  "palette": ["#e7e3ef", "#fbfbfa", "#3c393f", "#9579c9", "#e8aa7c"],
  "dhash": "3096acca8ecc7196",
  "imageUrl": "https://i.pinimg.com/originals/30/60/8b/30608b7df4499769fea5216ad87f1372.jpg"
}
```

| Campo | O que significa |
|---|---|
| `ref` | A `Ref` inteira, como estava quando foi salva. É a origem e o crédito: `pageUrl`, `sourceLink`, `sourceDomain`, `author`, `collection` |
| `file` | O nome do arquivo da imagem dentro da pasta do Board |
| `mimeType`, `bytes` | O que foi escrito |
| `savedAt` | Data e hora em ISO |
| `palette`, `dhash` | Presentes quando quem chamou os passou (o pipeline calcula os dois) |
| `note` | Por que você salvou, em até 500 caracteres. Presente quando o `save` recebeu um `note`. Você pode editar |
| `imageUrl` | A URL que de fato respondeu ao download, depois dos recuos de tamanho. Pode ser diferente de `ref.imageUrl` |

`ref.author` é a conta do Pinterest que fixou a imagem, muitas vezes um colecionador e não o criador. `ref.sourceLink` é a página para a qual o pin aponta. Use os dois quando der o crédito, e veja [Dar crédito às suas referências](./recipes.md#dar-crédito-às-suas-referências).

## `index.json`

```json
{
  "version": 1,
  "boards": {
    "warm-light": { "name": "warm light", "files": ["01_1128714725389331478.jpg"] }
  }
}
```

A chave é o slug. `name` é o nome que você digitou. `files` é a ordem em que foram salvos. São dados simples: você pode editar. O código não confia neles. O nome de um arquivo listado precisa ser só o nome (sem caminho), e a imagem e o sidecar dele precisam existir dentro da Library, senão é pulado. Se você mudar o `name` para algo que gera outro slug, ou que tem uma quebra de linha ou outro caractere de controle, as ferramentas mostram o slug, para que o que você vê sempre abra o Board. O nome novo também abre.

Um agente lê a Library com a ferramenta [`library`](./tools.md#library). Funções de leitura: `listBoards(root)` devolve todos os Boards do índice. `readBoard(root, board)` devolve o nome de um Board, a pasta e as Refs salvas com os caminhos, ou `undefined` quando ele não existe. `listBoard(root, board)` devolve os Sidecars de um Board na ordem do índice, e uma lista vazia para um Board desconhecido.

### Quando o `index.json` falta ou está quebrado

Um conflito de merge pode quebrá-lo, e você pode apagá-lo sem querer. Nesse caso a lista é refeita a partir dos Sidecars em disco, e o resultado da ferramenta avisa em `rebuilt`:

- O `library` e o `moodboard` usam a lista em memória. Eles nunca escrevem o `index.json`.
- O próximo `save`, ou `remove` que tire alguma coisa, escreve um `index.json` novo. Um arquivo quebrado é antes guardado ao lado, como `index.json.broken-<time>`. Apague essa cópia quando não precisar dela.
- A lista nova só tem as imagens com nome dado pelo `save`, que existem e que têm um Sidecar válido, tudo dentro da Library. Elas ficam na ordem do número do arquivo.
- Um Sidecar não guarda o nome do Board, então um Board refeito mostra o slug. O nome antigo ainda abre o Board, e volta com a próxima Ref que você salvar com ele. Digite o nome com os acentos: o primeiro nome que você usar para salvar, se não for o slug, vira o nome do Board. Se for `acao grafica`, o Board passa a se chamar assim, e `Ação Gráfica` cria um novo.
- Uma Library sem Refs salvas continua vazia.

## Usar de novo uma Ref salva

Uma Ref salva não precisa mais da Source dela:

- O `look` mostra a imagem salva, reduzida, quando a Source não consegue entregá-la: o pin saiu do ar ou a rede está desligada.
- O `save` em outro Board copia a imagem, a paleta e o dhash. A nota fica com o primeiro Board.
- O `palette` lê a miniatura, e responde com a paleta do Sidecar quando a miniatura não pode ser baixada.

A imagem só é usada quando está dentro da Library, é um arquivo JPEG, PNG, GIF ou WebP do tamanho que o Sidecar diz, e o Sidecar traz a mesma Source, key e URL de imagem da Ref. O `look` não decodifica WebP, GIF nem uma imagem muito grande (acima de 4096 px, um JPEG a partir de uns 10 megapixels, ou um JPEG cujos scans percorrem a imagem mais de 64 vezes), então essas falham com o erro da própria Source. O `palette` ainda responde por elas com as cores do Sidecar. Uma imagem da Library nunca entra no cache compartilhado. Os motivos estão no [ADR 0007](../adr/0007-saved-images-stand-for-their-refs.md).

## Confinamento de caminho e segurança

Salvar escreve arquivos, e um projeto clonado pode trazer uma Library, então os dois lados são defensivos. Estas regras são testadas em `test/library/` e `test/server/library.test.ts`.

| Regra | Como |
|---|---|
| Nada fora da Library | `assertInside` recusa um caminho que sai da raiz, por `..` ou por caminho absoluto, e confere de novo depois de resolver os symlinks do pai existente mais próximo |
| Uma Library do arquivo de config fica no projeto | Um `library` do `botticelli.config.json` precisa ficar dentro do diretório de trabalho, lexicamente e depois de resolver os symlinks da raiz ou do pai existente mais próximo; senão o `save`, o `remove`, o `moodboard` e o `library` do servidor MCP recusam (`outside the project folder`). Só `BOTTICELLI_LIBRARY` pode apontar para fora, symlink incluído |
| Uma raiz padrão que é symlink é recusada | Quando nem `library` na config nem `BOTTICELLI_LIBRARY` estão definidos, o `save`, o `remove`, o `moodboard` e o `library` recusam (`outside the library`) se o próprio `refs/` for um symlink |
| Nada lido de fora | Um `index.json`, uma imagem ou um Sidecar que é um symlink para fora da Library é recusado ou pulado, e a ferramenta `library` nunca devolve o caminho dele |
| A Source vence o Sidecar | Uma Ref lida de um Sidecar nunca substitui, por trás de um Handle, o que a própria Source disse sobre aquela Ref |
| Sem symlinks quebrados | Um symlink quebrado no caminho é recusado: o código nunca confia para onde ele aponta |
| Sem sobrescrever | Um save primeiro confere o nome com `lstat`, então qualquer coisa que já esteja nele, até um symlink quebrado, conta como nome em uso. Depois o arquivo é criado com criação exclusiva (`O_EXCL`). Se o nome está em uso, um sufixo é acrescentado (`-2`, `-3`, ...) |
| Sem saves pela metade | A imagem e o sidecar são criados juntos. Se o sidecar ou a atualização do índice falhar, os arquivos são removidos |
| Só os próprios arquivos são apagados | O `remove` só apaga um arquivo quando ele está listado naquele Board, o nome e o Sidecar são o que o `save` escreve, e ele é um arquivo comum na pasta do próprio Board. Um symlink, uma pasta de Board e qualquer outro arquivo são recusados |
| Índice atômico | O `index.json` é escrito em um arquivo temporário e renomeado por cima do antigo. Um arquivo quebrado é copiado para `index.json.broken-<time>` antes de ser substituído |
| Uma mudança por vez | Um `save` ou `remove` segura o `index.lock` na raiz da Library enquanto muda os arquivos, então dois processos nunca perdem as entradas um do outro |
| Limite de tamanho | 30 MB por arquivo por padrão (opção `maxBytes`). Um arquivo maior é recusado |
| Nomes de Board seguros | Um Board chamado `__proto__` ou `constructor` é uma chave comum, não um risco de protótipo |
| Nomes com limite | O tamanho do nome de um Board, de uma chave do `index.json` ou da key de uma Ref é conferido ou cortado antes de qualquer outra coisa. Uma entrada do índice com a chave longa demais é pulada |
| Só tipos conhecidos | Só os cinco tipos MIME acima são escritos |

Duas sessões de agente no mesmo projeto podem salvar ao mesmo tempo. Cada save cria o `index.lock` com o id do processo, o nome da máquina e a hora, e o remove quando termina, alguns milissegundos depois. O download acontece antes disso, então não bloqueia ninguém. Outro save espera até 10 segundos e então falha com um erro que diz o processo e o arquivo. Um lock deixado por um processo que terminou é assumido: depois de 2 segundos quando o processo rodava nesta máquina, depois de 60 segundos nos outros casos. Enquanto isso acontece, você pode ver um `index.lock.2` por um instante. A versão 0.5.0 e as anteriores não conhecem o lock, então não as misture com uma mais nova na mesma Library.

O download é uma etapa separada. `fetchImage` só aceita URLs HTTPS nos hosts de CDN da própria Source ([Fontes](./sources.md#hosts-com-que-o-código-fala)).

## O cache

O cache serve para páginas e miniaturas que você provavelmente vai buscar de novo. Ele não é a Library. Apagá-lo não faz você perder nada do que salvou.

| Propriedade | Valor |
|---|---|
| Pasta | `BOTTICELLI_CACHE_DIR`, senão `~/.cache/botticelli` |
| Estrutura | `<dir>/<namespace>/<sha256 of namespace+key>.json` ou `.bin` |
| Permissões | Pastas `0700`, arquivos `0600` |
| Namespace | Precisa casar com `[A-Za-z0-9][A-Za-z0-9._-]*`. Senão, `RefusedError` |
| TTL | Definido por quem chama em cada escrita. Entradas JSON precisam de um. Entradas de bytes sem TTL nunca expiram |
| Limite de tamanho | 200 MB somando todos os namespaces |
| Limpeza | Depois de uma escrita, no máximo uma vez por minuto: os arquivos mais antigos (pela data de modificação) são removidos até o total caber. Arquivos temporários com mais de 60 s são removidos |
| Entradas ruins | Uma entrada expirada, truncada ou malformada é apagada e tratada como um miss |
| Erros de escrita | Registrados no stderr como `[botticelli] cache: …`. Eles nunca fazem a chamada falhar |

Os TTLs não estão no código do cache. Quem escolhe é o servidor: 24 horas para páginas de busca (namespace `search`) e 7 dias para miniaturas (namespaces `thumb-thumb`, `thumb-medium` e `thumb-large`, um por tamanho). Uma página de busca é identificada pela Source, a consulta, o limit, o cursor e os filtros. A Source Pinterest não usa o cache sozinha. Só o servidor usa.

## Moodboards

> **Status:** pronto (M3b, #4).

Um Moodboard é uma página HTML estática de um Board: as Refs salvas, a paleta consolidada e os créditos. A ferramenta `moodboard` escreve a página em `refs/<board>/moodboard.html` e devolve `{ path, refs, palette }`. Rode a ferramenta de novo depois de salvar mais Refs e ela substitui a página. Ela nunca mexe nas imagens, nos Sidecars nem no `index.json`.

![Uma página de Moodboard do Board poster typography: a paleta combinada, as Refs numeradas com seus créditos](../assets/examples/moodboard.jpg)

- As Refs e os créditos vêm dos Sidecars do Board. Uma Ref cuja imagem não existe mais fica de fora. Um Board sem Refs salvas é um erro (`Board "<name>" has no saved refs`).
- A paleta consolidada (com o título *Palettæ*) vem de `mergePalettes`. Ela usa a paleta de cada Sidecar.
- O visual segue a identidade de [Visual identity](../brand.md): papel Charta, tinta Sepia, um filete vermelho sob o título.
- As Refs ficam em colunas: 4 em tela larga, 2 abaixo de 700 px e 1 abaixo de 400 px. Cada uma tem um número (`Tab. 01`), o título, o autor, um link para o site de origem, a sua nota quando existe, e as suas próprias amostras de cor.
- A lista de créditos (com o título *Fontes*) fica no rodapé, numerada como as Refs. Cada linha traz o autor, o link de origem e a página do Pinterest, quando a Ref tem uma:

```html
<li value="1">candidasintbk &middot; source <a href="https://trimrly.com/tajqH" rel="noopener noreferrer">https://trimrly.com/tajqH</a></li>
```

- É HTML e CSS simples, sem script. As imagens são ligadas pelo nome relativo do arquivo, então você pode abrir a página direto do disco ou hospedar a pasta inteira do Board onde quiser.
- O texto vindo de um Sidecar, a nota incluída, é escapado. Um link só é criado para endereços `http:` e `https:`.
- A página pede duas fontes, Cinzel e EB Garamond, ao Google Fonts. Sem internet, ou se o pedido for bloqueado, a página usa Georgia. O servidor em si não faz esse pedido. Quem faz é o seu navegador, quando você abre a página.
- A página é escrita em um arquivo temporário e renomeada, então um symlink em `moodboard.html` é substituído, não seguido.
- A ferramenta `save` baixa a imagem de uma Ref no tamanho original, então uma Ref de vídeo é salva como a imagem estática dela.

## Solução de problemas / FAQ

**`Path … is outside the library`.** Você passou um caminho que sai da Library, ou uma das pastas dela é um symlink que aponta para outro lugar. Use um caminho dentro da Library.

**Um resultado diz `index.json is broken` ou `is missing`.** Você não perde nada: as Refs foram encontradas pelos Sidecars, e o próximo `save` escreve um `index.json` novo. Para manter os nomes dos Boards e uma ordem que você mudou à mão, corrija o arquivo você mesmo antes de salvar ([detalhes](#quando-o-indexjson-falta-ou-está-quebrado)).

**`Another process … is saving to this Library`.** Outra sessão está escrevendo, ou uma foi interrompida no meio. Tente de novo: um lock deixado para trás é assumido em até um minuto. Se nenhum outro botticelli está rodando, você pode apagar o `index.lock`.

**`Cannot save "text/html": not a supported image or video type`.** O download não era uma imagem. Confira a URL. Uma página de CDN que não é uma imagem costuma parar antes, com `<url> answered with text/html, not an image`.

**Um arquivo tem o sufixo `-2`.** O primeiro nome já estava em uso, talvez por um arquivo que você adicionou à mão. O sufixo é proposital: nada é sobrescrito.

**Posso colocar a Library no git?** Pode. O `.gitignore` do próprio repositório ignora `/refs/` só para testes locais. Mantenha os sidecars junto das imagens: eles guardam o crédito.

**Como tiro uma Ref de um Board?** Peça ao agente, que usa o [`remove`](./tools.md#remove). Você também pode apagar a imagem e o Sidecar dela: uma entrada sem imagem fica de fora.

**Posso mover ou renomear a pasta de um Board?** Não faça isso. O `index.json` lista a pasta pelo slug.

**Onde está o meu cache?** Em `~/.cache/botticelli`, ou em `BOTTICELLI_CACHE_DIR`. Pode apagar sem medo.

Mais mensagens estão em [Solução de problemas](./troubleshooting.md#library). Mais perguntas estão no [FAQ](./faq.md#library).
