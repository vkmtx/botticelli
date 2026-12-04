<p align="center"><img src="../assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Login

> **Status:** planejado (M5, #6). Esta página descreve o design do [ADR 0004](../adr/0004-optional-login.md). Os nomes podem mudar. Nada disto existe em `src/` ainda.

## Em um minuto

O botticelli funciona sem login e vai continuar assim. O login é opcional e você precisa ativar. Se você quer as poucas coisas que dependem dele, aponte uma variável de ambiente para um arquivo de cookie que você mesmo criou, fora de qualquer chat. Use uma conta secundária.

## O que o login libera

| Capability | Sem login | Com login |
|---|---|---|
| Related encadeado a partir dos resultados de busca | Não. Os ids da busca são anônimos (`e1_…`) e não podem ser consultados | Sim. Voltam ids reais, então `related` pode dar um salto atrás do outro |
| Boards privados | Não | Sim |
| Visual search (`visual_search`) | Não. Responde 401 | Só se o probe do M5 passar. Se falhar, a Capability continua `false` e o motivo é documentado |
| `RelatedModulesResource` | Precisa de login | Funciona |

Todo o resto (search, related de um salto, boards públicos, detalhes de pin) funciona sem login ([Fontes](./sources.md)).

## Como vai funcionar

1. Você cria um arquivo de cookie. Faça isso fora de qualquer chat. O agente nunca vê o valor.
2. Você define `BOTTICELLI_PINTEREST_COOKIE_FILE` com o caminho dele.
3. O arquivo não pode ser legível por grupo nem por outros (por exemplo, `chmod 600`). Se for, o botticelli o recusa.
4. O cookie só é usado nas capabilities que precisam dele, ou como alternativa quando uma chamada anônima responde `401` ou `412`.
5. Daí `capabilities()` do Pinterest passa a refletir se existe uma sessão válida.

O formato do arquivo de cookie e como exportá-lo serão decididos no M5. Esta página será atualizada então.

```sh
# Planned. Do not paste the cookie into a chat.
chmod 600 ~/.config/botticelli/pinterest.cookie
export BOTTICELLI_PINTEREST_COOKIE_FILE=~/.config/botticelli/pinterest.cookie
```

## Promessas de segurança

- O valor do cookie nunca aparece em logs, erros nem na saída das ferramentas.
- O arquivo é lido do disco. O valor nunca passa pelas ferramentas MCP.
- Arquivos legíveis por grupo ou por todos são recusados.
- O pull request do M5 passa por uma revisão de segurança, porque lida com uma credencial.

## Use uma conta secundária

Fazer scraping com login pode restringir a conta. Use uma conta que você possa perder. Não use a sua conta principal do Pinterest.

## Solução de problemas / FAQ

**Preciso fazer login?** Não. Search, related de um salto, boards e detalhes de pin funcionam sem.

**Onde eu colo o meu cookie?** Em nenhum chat. Coloque-o no arquivo. Se você colou um cookie em um chat ou em uma issue, saia dessa sessão no Pinterest para revogá-lo.

**O arquivo é recusado.** Rode `chmod 600` nele.

**O agente pode fazer login por mim?** Não. É de propósito.

**O `visual_search` vai aparecer?** Só se o probe com login funcionar. Veja [Ferramentas](./tools.md#visual_search).
