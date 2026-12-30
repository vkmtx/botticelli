<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# FAQ

> **Status:** pronto (M3b, #4). Cobre o que está pronto até o M3b. Esta página reúne em um só lugar as perguntas de todos os guias. Cada resposta leva à página que tem o detalhe. As FAQs de cada página continuam onde estão.

## Em um minuto

Encontre a sua pergunta em Instalação, Uso, Library, Pinterest e termos ou Privacidade. Para uma mensagem de erro, use [Solução de problemas](./troubleshooting.md).

## Instalação

**O que eu preciso?** Node 22.19 ou mais novo. Mais nada: sem compilador e sem módulos nativos ([Instalação](./install.md#requisitos)).

**Existe um pacote npm ou `npx botticelli`?** Ainda não. Instale o tarball da release no GitHub, ou faça o build de um clone ([Instalação](./install.md#instale-o-servidor)).

**`npm ci` falha com um erro de engine.** O seu Node é mais antigo que 22.19.0. Confira com `node --version` ([Primeiros passos](./getting-started.md#solução-de-problemas--faq)).

**O agente não lista o botticelli.** Reinicie o agente e confirme que `botticelli` roda em um terminal ([Solução de problemas](./troubleshooting.md#o-agente-não-lista-o-botticelli)).

**Onde o servidor procura `botticelli.config.json` e `refs/`?** Na pasta em que ele inicia. Ele não procura nas pastas acima ([Instalação](./install.md#onde-o-servidor-inicia-importa), [Configuration](./configuration.md#solução-de-problemas--faq)).

**Mudei o `botticelli.config.json` e nada aconteceu.** O servidor lê o arquivo uma vez, na partida. Reinicie o servidor ([Configuration](./configuration.md#solução-de-problemas--faq)).

**Como eu desinstalo?** `npm uninstall -g botticelli`, e depois remova a entrada das configurações do seu cliente. A sua Library não é tocada ([Instalação](./install.md#desinstalação)).

**Por que eu precisaria de um proxy, e como configuro um?** Só se o Pinterest estiver bloqueado na sua rede. Defina `BOTTICELLI_PROXY` (ou `HTTPS_PROXY`). `BOTTICELLI_PROXY` tem prioridade ([Configuration](./configuration.md#variáveis-de-ambiente-prontas)).

## Uso

**Como é uma sessão típica?** `search` com uma Sheet, `look` nos números de que você gostou, `save` em um Board e depois `moodboard` ([Primeiros passos](./getting-started.md), [Receitas](./recipes.md)).

**Eu preciso citar as ferramentas no prompt?** Não. Descreva o trabalho e o agente escolhe as ferramentas.

**Por que `search` devolve menos Refs do que o meu `limit`?** A Source lê até 12 páginas para completar o `limit`, mas filtros muito rígidos ainda podem deixar menos, e o Pinterest encerra alguns feeds mais cedo. Passe `next` como `cursor` para ver mais ([Tools](./tools.md#search)).

**Por que não consigo chamar `related` em um resultado de busca?** Só sem login: o Pinterest então não dá pin id aos resultados de busca, então não há o que consultar. Cole um link de pin, ou configure o [login](./login.md) opcional, que dá ids reais aos resultados de busca. ([Solução de problemas](./troubleshooting.md#uma-ref-de-search-não-funciona-em-related)).

**Qual é a diferença entre `#3` e `p:3f9a`?** `#3` é uma posição no último resultado e muda a cada nova busca. `p:3f9a` é estável durante a sessão inteira. Nenhum dos dois sobrevive a uma nova sessão ([Tools](./tools.md#handles)).

**Dá para buscar por cor?** Não diretamente. O agente pode comparar as paletas que recebe de `search` e `palette` ([Receitas](./recipes.md#combinar-com-a-paleta-de-uma-marca)).

**O que acontece quando uma Source não consegue fazer algo?** A ferramenta responde com um erro claro que nomeia a Source e a Capability ([Tools](./tools.md#solução-de-problemas--faq)).

**O que o `crop` faz no `visual_search`?** Ele limita a busca a uma região da imagem do pin. `{ "x": 0, "y": 0, "w": 1, "h": 0.5 }` é a metade de cima. Deixe de fora para usar a imagem inteira. O `visual_search` precisa de um [login](./login.md) ([Tools](./tools.md#visual_search)).

**O que limita o fato de o Pinterest estar sem login?** Funcionam: `related` de um salto a partir de um pin que você cola, boards públicos, detalhes de pin e busca. A busca visual e o encadeamento do `related` a partir de resultados de busca precisam do [login](./login.md) opcional. Boards privados com login não foram testados ([Sources](./sources.md#capabilities)).

## Library

**Para onde vão as imagens que eu salvo?** Para `refs/<board>/`, na pasta em que o servidor iniciou, ou na pasta indicada em `BOTTICELLI_LIBRARY` ou em `library` no arquivo de config ([Library and moodboards](./library-and-moodboards.md#estrutura-em-disco)).

**O que é um Sidecar?** O arquivo `.json` ao lado de cada imagem salva. Ele registra de onde a imagem veio, a paleta e o dhash ([Library and moodboards](./library-and-moodboards.md#campos-do-sidecar)).

**Qual é a diferença entre uma Collection e um Board?** Uma Collection é um grupo dentro de uma Source, como um board do Pinterest. Um Board é uma pasta de Refs salvas na sua Library ([Glossary](../glossary.md)).

**Um arquivo tem o sufixo `-2`.** O primeiro nome já estava em uso. Nada é sobrescrito, nunca ([Library and moodboards](./library-and-moodboards.md#solução-de-problemas--faq)).

**Posso colocar a Library no git?** Pode. Mantenha os Sidecars junto das imagens, porque eles guardam o crédito.

**Posso mover ou renomear a pasta de um Board?** Não faça isso. O `index.json` lista o Board pelo nome ([Library and moodboards](./library-and-moodboards.md#solução-de-problemas--faq)).

**O `save` sobrescreve arquivos ou deixa arquivos pela metade?** Não. Ele nunca sobrescreve, nunca escreve fora da Library e desfaz um save que falhou ([Library and moodboards](./library-and-moodboards.md#confinamento-de-caminho-e-segurança)).

**Onde fica o meu cache, e é seguro apagar?** Em `~/.cache/botticelli`, ou em `BOTTICELLI_CACHE_DIR`. Sim, é seguro. Ele guarda no máximo 200 MB ([Configuration](./configuration.md#solução-de-problemas--faq)).

**Posso compartilhar a página do Moodboard?** Pode. É HTML simples que referencia as imagens pelo nome do arquivo. Compartilhe a pasta inteira do Board. Dê crédito aos criadores ([Library and moodboards](./library-and-moodboards.md#moodboards)).

## Pinterest e termos

**O botticelli é afiliado ao Pinterest?** Não. É um projeto open source independente ([Privacy and terms](./privacy-and-terms.md)).

**Ele usa a API oficial do Pinterest?** Não. A API oficial não tem busca por palavra-chave para apps de terceiros, então o botticelli lê os mesmos recursos web que o site do Pinterest lê. Isso vai contra o espírito dos termos do Pinterest. Você usa por sua conta e risco ([Privacy and terms](./privacy-and-terms.md#termos-de-serviço)).

**O Pinterest vai me banir?** O uso anônimo não causou bloqueio nos testes. Isso não é garantia. Uma sessão com login pode restringir a conta, e é por isso que o login é opcional e pede uma conta secundária ([Login](./login.md)).

**Preciso fazer login?** Não ([Login](./login.md#solução-de-problemas--faq)).

**Posso usar as imagens no meu produto?** Não do jeito que estão. São referências. Peça permissão ao criador ([Privacy and terms](./privacy-and-terms.md#solução-de-problemas--faq)).

**O Pinterest mudou e nada funciona.** Veja [Solução de problemas](./troubleshooting.md#o-pinterest-mudou-alguma-coisa).

## Privacidade

**O botticelli envia as minhas queries para algum lugar além do Pinterest?** Não. Uma busca vai só para o Pinterest (`www.pinterest.com`, `pin.it` e `*.pinimg.com`). O Are.na é contatado quando você abre um canal, bloco ou imagem dele, e pelo `health`, e recebe só esse endereço ([Privacy and terms](./privacy-and-terms.md#o-que-é-enviado-para-onde)).

**Existe telemetria?** Nenhuma ([Privacy and terms](./privacy-and-terms.md#telemetria)).

**Ele guarda a minha senha do Pinterest?** Não. Ele nunca pede uma.

**O que ele guarda, e onde?** A sua Library, o arquivo de config opcional, os endpoints aprendidos em `~/.config/botticelli/endpoints.json` e o cache. Nada além disso ([Privacy and terms](./privacy-and-terms.md#o-que-é-guardado-e-onde)).

**O Moodboard chama outro serviço?** O seu navegador pede duas fontes ao Google Fonts quando você abre a página. O servidor não. Sem internet, a página usa Georgia.

**O agente vê as minhas imagens?** A Sheet é enviada ao seu agente como imagem, então o seu provedor de IA a vê, como acontece com qualquer imagem que você dá a um agente. Os arquivos salvos ficam no seu disco.
