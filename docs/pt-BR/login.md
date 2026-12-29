<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Login

> **Status:** pronto (M5, #6; caminho padrão, `logout`, aviso de expiração e estado do login no `health`, #49; a janela de navegador do `login`, #50). Design e resultados do probe: [ADR 0004](../adr/0004-optional-login.md) e [ADR 0006](../adr/0006-interactive-login.md). Testado ao vivo em 2026-12-05.

## Em um minuto

O botticelli funciona sem login e sempre vai funcionar. O login é opcional e só liga se você ativar. Para isso, rode `botticelli login pinterest` num terminal, ou peça ao seu agente que chame a ferramenta `login`. Uma janela de navegador abre na página de login do próprio Pinterest. Você entra ali, e o botticelli grava a sessão sozinho no caminho padrão ([Entrar](#entrar-login)). A próxima chamada ao Pinterest já a usa, sem reiniciar. Se não houver navegador disponível, [crie o arquivo de cookie à mão](#criar-o-arquivo-de-cookie-à-mão-alternativa). `BOTTICELLI_PINTEREST_COOKIE_FILE` aponta para outro lugar e substitui o padrão. Use uma conta secundária.

## O que o login libera

| Capability | Sem login | Com login (testado em 2026-12-05) |
|---|---|---|
| Ids reais de pin nos resultados de `search` | Não. Os ids são anônimos (`e1_…`) | Sim |
| `related` sobre um resultado de busca | Não. "… has no page of its own to look up" | Sim, então o `related` pode dar um salto atrás do outro |
| `visual_search` (um pin, ou um recorte dele) | Não. O Pinterest responde 401 | Sim |
| `RelatedModulesResource` (um segundo endpoint de related) | Não. Responde 412 | Sim |

Search, related de um salto a partir de um link de pin, boards públicos e detalhes de pin funcionam sem login ([Fontes](./sources.md)). Boards privados não foram testados.

## Entrar (login)

Dois jeitos, o mesmo fluxo:

- o comando `botticelli login pinterest` num terminal, que também funciona quando o servidor MCP não consegue iniciar;
- a ferramenta `login` com `{"source":"pinterest"}` ([`login`](./tools.md#login)).

O que acontece:

1. O botticelli abre uma janela do Chromium, com um perfil novo só dele (nunca o seu perfil do Chrome), na página de login do próprio Pinterest. Ele precisa do Google Chrome, de um Chromium instalado com `npx playwright install chromium`, ou de `BOTTICELLI_CHROME` apontando para um executável do Chrome ou do Chromium ([ordem de abertura do navegador](./resilience.md#ordem-de-abertura-do-navegador)).
2. Você entra ali, com uma **conta secundária**. Pode usar senha ou um login social. A senha vai só na página do Pinterest.
3. O botticelli confere que o login funciona, fecha a janela e grava o arquivo de cookie com modo 0600. Ele guarda só os cookies de `pinterest.com`, `www.pinterest.com` e dos hosts regionais `xx.pinterest.com` (como `br.pinterest.com`): o botticelli manda o login só para `www.pinterest.com`, então um cookie de outro domínio, inclusive de outro TLD do Pinterest como `pinterest.fr`, nunca é gravado. Ele grava no arquivo de cookie padrão, ou no caminho de `BOTTICELLI_PINTEREST_COOKIE_FILE` quando você a define.
4. A resposta nomeia o arquivo e a data em que a sessão expira. Ela nunca mostra um cookie. A próxima chamada ao Pinterest já usa o login, sem reiniciar.

Se você fechar a janela antes de entrar, o login é cancelado e nada é gravado. Se o cliente MCP cancelar a chamada `login` (ou desistir dela depois do próprio timeout de ferramenta), o botticelli fecha a janela e não grava nada, e o próximo `login` é aceito na hora. Se nada acontecer em 5 minutos, ele dá timeout e também não grava nada; a mensagem diz o tempo de espera real. Rode o `login` de novo. Se o Pinterest nunca responder à conferência do botticelli até lá (o endpoint pode ter mudado), a resposta diz que não deu para confirmar o login, e nada é gravado: rode o `health` e depois o `login` de novo. Quando não há navegador, a mensagem diz como instalar um, ou como criar o arquivo à mão.

Enquanto a janela está aberta, a ferramenta `login` manda uma notificação de progresso MCP a cada 10 segundos, mais ou menos, quando o cliente pediu progresso (um `progressToken`), então um cliente que renova o timeout a cada progresso continua esperando.

No terminal, o comando imprime `A browser window is opening: log in to pinterest there. botticelli waits up to 5 minutes.` e depois a resposta. Ele sai com 0 em caso de sucesso, 1 em caso de falha e 2 para um id de Source que ele não conhece.

O mesmo fluxo faz o login de novo quando a sessão expira: o aviso que diz que a sessão expirou nomeia `login pinterest` como a solução.

## Criar o arquivo de cookie à mão (alternativa)

Use isto quando não há navegador disponível para a janela acima. Faça isso fora de qualquer chat. O agente nunca precisa ver o valor.

1. Entre no pinterest.com com uma **conta secundária**. Use uma janela anônima ou outro perfil do navegador.
2. Abra o DevTools (`Cmd+Opt+I` no macOS, `F12` nos outros), vá em **Network** e recarregue.
3. Clique na primeira requisição para `www.pinterest.com`. Em **Request Headers**, clique com o botão direito no valor de `cookie` e escolha **Copy value**.
4. Grave num arquivo que só você pode ler e depois limpe o clipboard:

```sh
mkdir -p ~/.config/botticelli
(umask 077; pbpaste > ~/.config/botticelli/pinterest.cookie)   # Linux: xclip -o / wl-paste
chmod 600 ~/.config/botticelli/pinterest.cookie
pbcopy < /dev/null
```

5. Não clique em **Sair** nessa janela. Sair encerra a sessão e mata o cookie. Só feche a janela.

O arquivo também pode ser um `cookies.txt` no formato Netscape, o que curl e yt-dlp usam e que as extensões de exportar cookies gravam. O botticelli detecta o formato.

## Ativar

Coloque o arquivo no arquivo de cookie padrão. A presença dele liga o login:

| Sistema | Arquivo de cookie padrão |
|---|---|
| macOS e Linux | `~/.config/botticelli/pinterest.cookie` (dentro de `$XDG_CONFIG_HOME` quando ele é um caminho absoluto) |
| Windows | `%APPDATA%\botticelli\pinterest.cookie` |

Sem reiniciar e sem mudar config: o botticelli procura o arquivo a cada chamada ao Pinterest enquanto estiver sem login. Se o arquivo não existe, o botticelli continua anônimo e nada falha.

Para guardar o arquivo em outro lugar, defina a variável na config do servidor MCP. Ela substitui o arquivo de cookie padrão:

```json
{
  "mcpServers": {
    "botticelli": {
      "command": "botticelli",
      "env": { "BOTTICELLI_PINTEREST_COOKIE_FILE": "/Users/voce/.config/botticelli/pinterest.cookie" }
    }
  }
}
```

Use um caminho absoluto; o `~` não é expandido dentro do JSON. Reinicie o agente depois de adicionar ou mudar a variável.

## Como funciona

- O arquivo é lido na primeira chamada ao Pinterest. Um arquivo recusado é lido de novo na chamada seguinte, então uma correção vale sem reiniciar.
- Um arquivo no caminho padrão é conferido a cada chamada enquanto o botticelli estiver sem login, então um arquivo que você adiciona depois é pego na hora.
- O botticelli guarda só os cookies de `pinterest.com`, pula os vencidos e exige o `_pinterest_sess`.
- A partir daí, toda chamada de resource do Pinterest leva a sessão. Downloads de imagem e vídeo do CDN nunca levam. A sessão vai só para `pinterest.com`, `www.pinterest.com` e os hosts regionais `xx.pinterest.com`: um redirecionamento para qualquer outro lugar não é seguido.
- O Pinterest também pode responder a uma sessão que não aceita com um `200` normal, como se não houvesse login, e marcar a resposta com o cookie `_auth=0` (visto em 2026-12-28 com uma sessão inválida). O botticelli então pergunta à busca visual, que só responde com login, e só considera a sessão recusada quando a busca visual também a recusa. Ele pergunta com os cookies em uso, que o Pinterest pode ter renovado desde a leitura do arquivo. Se esses forem recusados, pergunta com os do arquivo, e volta a eles quando ainda funcionam. Se a busca visual não recusar a sessão, o login fica, e a pergunta não se repete por 5 minutos.
- Se o Pinterest recusar a sessão (401 ou 403, ou a resposta acima), o botticelli descarta a sessão e segue sem login. Nesse caso o `visual_search` falha com uma mensagem dizendo que precisa de login. Daí em diante, todo resultado de ferramenta traz uma linha `Notice:` dizendo que a sessão expirou, mandando rodar `login pinterest` (no terminal: `botticelli login pinterest`) ou trocar o arquivo, e nomeando o arquivo, até o login voltar.
- Enquanto o login funciona, o botticelli também percebe um arquivo trocado e usa o novo login a partir da próxima chamada, sem reiniciar. Se o novo arquivo for recusado, o login lido antes dele continua em uso, e todo resultado de ferramenta e o `health` dizem o motivo, até o arquivo ser corrigido. Se você apagar o arquivo de `BOTTICELLI_PINTEREST_COOKIE_FILE`, o login fica até o servidor reiniciar.
- O login volta quando o arquivo muda: o botticelli lê o arquivo de novo na chamada seguinte e o usa quando o conteúdo ou a data de modificação difere do que expirou. O mesmo arquivo expirado mantém o botticelli anônimo.
- O `health` mostra o login: se está ligado, de onde vem (`default` ou `env`), o caminho do arquivo, a data de expiração do cookie de sessão quando o arquivo a traz, e um aviso quando a sessão expira em menos de 7 dias. Ele nunca mostra o cookie ([`health`](./tools.md#health)).
- Se o arquivo estiver configurado mas for recusado e nenhum login anterior estiver em uso, toda chamada ao Pinterest falha e a mensagem diz o motivo. O botticelli não volta para o modo anônimo em silêncio.

## Sair (logout)

Dois jeitos, o mesmo efeito:

- a ferramenta `logout` com `{"source":"pinterest"}` ([`logout`](./tools.md#logout));
- o comando `botticelli logout pinterest`, que também funciona quando o servidor MCP não consegue iniciar.

O logout apaga o arquivo de cookie padrão e mais nada, e o botticelli fica anônimo a partir da próxima chamada, sem reiniciar. Ele apaga só o arquivo exato no caminho padrão. Um symlink ali é removido, nunca o alvo dele. Se não houver arquivo, ele avisa.

Com `BOTTICELLI_PINTEREST_COOKIE_FILE` definida, o logout não apaga nada. Ele responde que o login vem dessa variável; tire a variável da config do MCP para sair. Sair aqui não encerra a sessão no Pinterest. Para revogá-la, saia da conta no pinterest.com.

## Promessas de segurança

- O valor do cookie nunca aparece em logs, erros nem na saída das ferramentas. Os testes verificam isso.
- A senha vai só na página do próprio Pinterest, dentro da janela. O botticelli nunca a pede, e não existe campo de senha no chat nem nas ferramentas (a elicitation do MCP não é usada).
- O `login` guarda só cookies de `pinterest.com`. Cookies de outros sites que a janela vê, como o de um login do Google, são descartados.
- A janela é um Chromium com o sandbox ligado e um perfil novo só dela. O botticelli nunca abre o seu perfil do Chrome.
- O arquivo de cookie é gravado num arquivo temporário na mesma pasta com modo 0600 e depois renomeado sobre o destino, então um arquivo pela metade nunca fica no caminho, e um symlink ali é substituído, nunca atravessado.
- O valor é lido do disco ou tirado da janela pelo botticelli. Ele nunca passa pelas ferramentas MCP.
- No macOS e no Linux, um arquivo legível por grupo ou por outros é recusado.
- Um arquivo acima de 64 KB é recusado.
- O logout apaga um caminho só: o arquivo de cookie padrão. Nunca uma pasta, nunca um caminho que você passe, nunca o arquivo da variável de ambiente.
- O pull request do M5 passou por uma revisão de segurança. A janela do `login` também.

## Use uma conta secundária

Fazer scraping com login pode restringir a conta. Use uma conta que você possa perder, não a sua conta principal do Pinterest.

## Solução de problemas / FAQ

**Preciso fazer login?** Não. Tudo funciona sem login, menos o `visual_search` e o `related` encadeado a partir de resultados de busca.

**Como eu entro?** Rode `botticelli login pinterest`, ou peça ao seu agente que chame a ferramenta `login` ([Entrar](#entrar-login)).

**A janela não abre, ou a mensagem diz que não há navegador.** Instale o Google Chrome, rode `npx playwright install chromium`, ou defina `BOTTICELLI_CHROME` com um executável do Chrome ou do Chromium. Ou [crie o arquivo de cookie à mão](#criar-o-arquivo-de-cookie-à-mão-alternativa).

**Fechei a janela e nada foi gravado.** Isso é um login cancelado. Rode o `login` de novo e termine o login na janela.

**Como eu saio?** Chame a ferramenta `logout` ou rode `botticelli logout pinterest` ([Sair](#sair-logout)).

**Onde eu colo o meu cookie?** No arquivo, nunca num chat. Se você colou um cookie num chat ou numa issue, saia dessa sessão no Pinterest para revogá-lo e crie um arquivo novo.

**"… can be read by other users".** Rode `chmod 600` no arquivo. A próxima chamada lê o arquivo de novo; não precisa reiniciar.

**"… has no live _pinterest_sess cookie".** Você copiou os cookies de uma página sem login, ou de outro site. Entre na conta e copie de novo.

**O `visual_search` diz que o login foi recusado.** A sessão venceu ou foi encerrada. Rode `botticelli login pinterest` de novo, ou troque o arquivo de cookie por uma exportação nova. O botticelli o lê de novo na próxima chamada; não precisa reiniciar.

**Uma linha `Notice:` diz que a sessão do Pinterest expirou.** Mesma solução: rode `login pinterest` (no terminal, `botticelli login pinterest`), ou grave um arquivo de cookie novo no caminho que o aviso nomeia. O aviso fica em todo resultado de ferramenta até o botticelli ler um arquivo diferente.

**Quanto tempo o cookie dura?** O `_pinterest_sess` medido em 2026-12-05 tinha cerca de um ano pela frente. Sair da conta encerra antes.

**O agente pode fazer login por mim?** Ele pode abrir a janela, com a ferramenta `login`. Ele não digita a senha: você entra na página do próprio Pinterest e o agente nunca vê a senha nem o cookie. É de propósito.
