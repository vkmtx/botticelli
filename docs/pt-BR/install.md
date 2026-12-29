<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Instalação

> **Status:** pronto (M3b, #4). A v0.6.0 está publicada só no GitHub. Ainda não existe pacote no npm, então não há `npx botticelli`. Você instala a partir do tarball da release ou de um clone. As configurações de cada cliente abaixo foram conferidas na documentação do próprio cliente em 2026-12-02. Só o Claude Code foi testado com um cliente rodando; os outros não foram verificados no app, e a entrada do Windows com caminhos completos também não foi verificada no Windows. Os clientes mudam suas configurações com frequência, então, se algo não bater, siga a documentação do cliente e mantenha o mesmo `command`.

## Em um minuto

Você precisa do Node 22.19 ou mais novo. Baixe o arquivo da release, instale com `npm install -g` e adicione uma entrada nas configurações MCP do seu agente. O comando é sempre `botticelli` e não leva argumentos. Depois peça uma busca ao agente. [Primeiros passos](./getting-started.md) mostra a primeira sessão.

## Requisitos

- Node.js `22.19.0` ou mais novo. Confira com `node --version`. O CI roda Node 22 e 24.
- Acesso de rede a `www.pinterest.com`, `pin.it` e `*.pinimg.com` para o Pinterest, e a `api.are.na`, `images.are.na` e `d2w9rnfcy7mm78.cloudfront.net` para o Are.na. Nenhum outro endereço é contatado ([Privacidade e termos](./privacy-and-terms.md#o-que-é-enviado-para-onde)).

## Instale o servidor

### A partir da release

Baixe o tarball da [release v0.6.0](https://github.com/vkmtx/botticelli/releases/tag/v0.6.0), verifique e instale.

```sh
curl -fLO https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz
```

No Windows PowerShell, baixe com:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz -OutFile botticelli-0.6.0.tgz
```

Verifique o download antes de instalar. Este passo é opcional e recomendado. Ele precisa da [GitHub CLI](https://cli.github.com/) com login feito (`gh auth login`):

```sh
gh attestation verify botticelli-0.6.0.tgz -R vkmtx/botticelli
```

O comando confere se o arquivo é exatamente um que um workflow do GitHub Actions deste repositório construiu e assinou. Se a verificação falhar, não instale o arquivo.

Depois instale. Isso coloca o comando `botticelli` no seu PATH.

```sh
npm install -g ./botticelli-0.6.0.tgz
```

Baixe o arquivo primeiro. O npm 12 se recusa a instalar um tarball direto de uma URL, a menos que você passe `--allow-remote=all`. Instalar o arquivo local funciona com o npm 10, 11 e 12. Você pode apagar o tarball depois da instalação.

Confira o comando:

```sh
command -v botticelli     # macOS, Linux
where botticelli          # Windows
```

Ele imprime o caminho do comando instalado. O servidor não tem opções. Rodando à mão, ele espera em silêncio por um cliente MCP (pare com `Ctrl+C`). Se a conferência não achar nada, a pasta global do npm não está no seu PATH (`npm prefix -g` mostra qual é).

### A partir de um clone

Use este caminho para testar o código mais recente ou para trabalhar no botticelli.

```sh
git clone https://github.com/vkmtx/botticelli.git
cd botticelli
npm ci
npm run build
npm install -g .
```

Para pular a instalação global, defina `command` como `node` e `args` como `["/absolute/path/to/botticelli/dist/server/index.js"]` no seu cliente.

## A configuração única

Todos os clientes abaixo aceitam a mesma entrada. Esta é a forma padrão:

```json
{
  "mcpServers": {
    "botticelli": {
      "command": "botticelli"
    }
  }
}
```

As diferenças são o arquivo onde ela vai, o nome da chave em alguns clientes e se o cliente define o diretório de trabalho. Leia a próxima seção antes dos passos de cada cliente.

## Onde o servidor inicia importa

O servidor usa a pasta em que ele é iniciado. Essa pasta guarda a sua Library (a biblioteca de imagens salvas, `refs/`) e o seu `botticelli.config.json` opcional ([Configuração](./configuration.md#arquivo-de-configuração-do-projeto-botticelliconfigjson)). O servidor não procura nas pastas acima.

| Cliente | Inicia o servidor em | O que fazer |
|---|---|---|
| Claude Code | a pasta em que você iniciou o `claude` | Inicie o Claude Code a partir do seu projeto |
| VS Code | a pasta do seu workspace (o campo `cwd` usa ela por padrão) | Nada |
| Codex CLI | definida com `cwd` na configuração | Adicione `cwd = "/path/to/project"` |
| Claude Desktop, Cursor, Windsurf | não definida pelo formato da configuração | macOS e Linux: use o wrapper abaixo. Windows: use a entrada com caminhos completos abaixo |

Para um cliente sem configuração de diretório de trabalho, diga a ele onde está o projeto. No macOS e no Linux, rode o servidor por um shell que troca de pasta primeiro:

```json
{
  "mcpServers": {
    "botticelli": {
      "command": "sh",
      "args": ["-c", "cd /absolute/path/to/project && exec botticelli"]
    }
  }
}
```

No Windows, use caminhos completos e nenhum shell, porque o `cmd` procura programas na pasta atual antes do PATH. Esta entrada traz o caminho completo de cada arquivo, então nenhum programa é procurado pelo nome:

```json
{
  "mcpServers": {
    "botticelli": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\botticelli\\dist\\server\\index.js"],
      "env": { "BOTTICELLI_LIBRARY": "C:\\path\\to\\project\\refs" }
    }
  }
}
```

Para descobrir os seus caminhos, abra um terminal novo na sua pasta de usuário, não em um projeto. `where.exe node` mostra o primeiro. `npm root -g` mostra a pasta que contém `botticelli\dist\server\index.js`. Use esses dois arquivos, e não o `botticelli.cmd`, que procura o `node` pelo nome. Com essa entrada o servidor continua iniciando na pasta que o cliente escolher, então ele não lê o `botticelli.config.json` do projeto.

Sem nada disso, a Library vai parar em `refs/`, dentro da pasta que o cliente escolher. Essa pode ser uma pasta onde você não tem permissão de escrita, e aí o `save` falha com um erro de permissão. Para manter a Library num lugar fixo, defina `BOTTICELLI_LIBRARY` com um caminho absoluto no `env` do servidor no cliente; um `library` no `botticelli.config.json` precisa ficar dentro da pasta em que o servidor roda ([Configuração](./configuration.md#variáveis-de-ambiente-prontas)).


## Claude Code

A partir da pasta do seu projeto:

```sh
claude mcp add -s project botticelli -- botticelli
```

O `-s project` grava o servidor no `.mcp.json` na raiz do projeto, então todo mundo que abrir o projeto o recebe. O `--` separa as opções do Claude do comando. Use `-s user` para tê-lo em todos os projetos, ou omita o `-s` para deixá-lo só para você neste projeto. O Claude Code pede que você aprove um servidor de projeto na primeira vez que iniciar nele.

Confira: rode `claude mcp list`, ou digite `/mcp` dentro de uma sessão. Você deve ver `botticelli` conectado.

## Claude Desktop

Abra o menu do Claude, depois Settings, Developer e Edit Config. Isso abre o `claude_desktop_config.json`:

| Sistema | Caminho |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

Adicione a [configuração padrão](#a-configuração-única), com o [wrapper ou a entrada do Windows](#onde-o-servidor-inicia-importa) se quiser uma pasta de projeto fixa. Feche o Claude Desktop por completo e abra de novo. Depois abra o menu de conectores embaixo da caixa de mensagem: `botticelli` deve aparecer com as suas ferramentas.

Se falhar, procure uma vírgula sobrando no JSON. Um app de desktop pode não compartilhar o PATH do seu terminal. Se o `botticelli` não for encontrado, coloque o caminho completo dele em `command` (no Windows, use a [entrada com caminhos completos](#onde-o-servidor-inicia-importa)).


## Cursor

Coloque a [configuração padrão](#a-configuração-única) em um destes arquivos:

- `.cursor/mcp.json` no seu projeto, só para este projeto.
- `~/.cursor/mcp.json`, para todos os projetos.

Reinicie o Cursor, abra as configurações de MCP e confira se o `botticelli` mostra as suas ferramentas. Para uma pasta de projeto fixa, use o [wrapper ou a entrada do Windows](#onde-o-servidor-inicia-importa). O Cursor expande `${workspaceFolder}` em `command` e `args`, então dentro do wrapper do macOS e do Linux você pode escrever `cd ${workspaceFolder} && exec botticelli`.


## VS Code

Crie o `.vscode/mcp.json` no seu workspace. Este arquivo usa `servers`, não `mcpServers`, e pede um `type`:

```json
{
  "servers": {
    "botticelli": {
      "type": "stdio",
      "command": "botticelli"
    }
  }
}
```

O VS Code inicia o servidor na pasta do seu workspace, então a Library cai dentro do seu projeto. Abra a Command Palette, rode **MCP: List Servers** e inicie o `botticelli` se ele estiver parado.

A própria documentação do VS Code agora chama o `.vscode/mcp.json` de formato de um harness obsoleto. Ela aponta as novas configurações para um `.mcp.json` na raiz do workspace que usa a entrada padrão `mcpServers`, atrás de uma configuração experimental (`chat.mcp.workspaceRootConfig.enabled`). Se o servidor não aparecer a partir do `.vscode/mcp.json` na sua versão, tente esse arquivo com a [configuração padrão](#a-configuração-única).


## Codex CLI

Adicione isto ao `~/.codex/config.toml`, ou ao `.codex/config.toml` em um projeto confiável:

```toml
[mcp_servers.botticelli]
command = "botticelli"
```

Para fixar a pasta de trabalho, adicione `cwd`:

```toml
[mcp_servers.botticelli]
command = "botticelli"
cwd = "/absolute/path/to/project"
```

Ou deixe o Codex escrever: `codex mcp add botticelli -- botticelli`. Rode `codex mcp list` para conferir.

## Windsurf

No Cascade, abra o menu MCP e escolha **Open MCP config file**. Isso abre o `mcp_config.json`. Adicione a [configuração padrão](#a-configuração-única) (com o [wrapper ou a entrada do Windows](#onde-o-servidor-inicia-importa) para uma pasta fixa), salve e aperte o botão de atualizar no menu MCP.

Use a ação do menu em vez de um caminho. O Windsurf já mudou esse arquivo de lugar entre versões (as mais antigas usavam `~/.codeium/windsurf/mcp_config.json`; a documentação atual cita `~/.config/devin/mcp_config.json` no macOS e no Linux e `%AppData%/devin/mcp_config.json` no Windows).


## Confira se funciona

1. Liste as ferramentas. No Claude Code, rode `/mcp`. Nos outros clientes, abra o painel de MCP ou de ferramentas. Você deve ver o `botticelli` com quinze ferramentas: `search`, `look`, `related`, `collection`, `visual_search`, `get`, `palette`, `frames`, `save`, `remove`, `moodboard`, `library`, `health`, `login` e `logout`.
2. Peça ao agente: "Search for brutalist poster typography with botticelli, and show me the sheet." Você deve receber uma contact Sheet (folha de contato) numerada.

A partir de um clone, `node scripts/e2e.mjs --list` imprime os nomes das ferramentas sem cliente e sem rede. Sem o `--list`, ele roda uma busca completa, com look, save e moodboard, no Pinterest de verdade, em uma pasta temporária.

Se o servidor não aparecer, veja [Solução de problemas](./troubleshooting.md#o-agente-não-lista-o-botticelli).

## Desinstalação

```sh
npm uninstall -g botticelli
```

Depois remova a entrada `botticelli` das configurações do seu cliente (`claude mcp remove botticelli` no Claude Code). A sua Library (`refs/`) é sua e não é tocada. O cache (`~/.cache/botticelli`) e os endpoints aprendidos (`~/.config/botticelli/endpoints.json`) podem ser apagados sem risco.

## Solução de problemas / FAQ

**`npm error code EALLOWREMOTE`.** Você passou uma URL de tarball para o npm 12. Baixe o arquivo primeiro e instale o arquivo local. Veja [Solução de problemas](./troubleshooting.md#npm-eallowremote).

**O `curl` no Windows falha ou trava.** Use o `Invoke-WebRequest`, como mostrado acima. Veja [Solução de problemas](./troubleshooting.md#curl-no-windows).

Há mais respostas no [FAQ](./faq.md).
