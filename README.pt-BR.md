<p align="center"><img src="./docs/assets/brand/banner.jpg" alt="botticelli: um mapa estelar renascentista com uma figura surgindo sobre uma concha, o vento oeste, as três Graças e Hermes" width="820"></p>

<p align="center">
  <a href="https://github.com/vkmtx/botticelli/actions/workflows/ci.yml?query=branch%3Adev"><img src="https://github.com/vkmtx/botticelli/actions/workflows/ci.yml/badge.svg?branch=dev" alt="CI"></a>
  <a href="https://github.com/vkmtx/botticelli/actions/workflows/codeql.yml?query=branch%3Adev"><img src="https://github.com/vkmtx/botticelli/actions/workflows/codeql.yml/badge.svg?branch=dev" alt="CodeQL"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="Licença: MIT"></a>
  <a href="https://github.com/vkmtx/botticelli/releases"><img src="https://img.shields.io/github/v/release/vkmtx/botticelli?include_prereleases" alt="Última versão"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D22.19-339933" alt="Node.js >=22.19"></a>
</p>

<div align="center">

[English](README.md) · Português

</div>

# botticelli

Motor de referências visuais para agentes de IA, como servidor MCP. Garimpe o Pinterest e canais do Are.na, descarte o ruído (lojas de templates, miniaturas de baixa resolução, reposts), veja o que sobrou em uma única folha de contato numerada, salve as escolhidas com a origem e a paleta, e monte um moodboard.

> **Status:** em construção. A v0.6.0 está publicada no GitHub; o pacote npm ainda não. Veja os [marcos](https://github.com/vkmtx/botticelli/issues).

## O que funciona hoje

O servidor MCP funciona. Ele tem quinze ferramentas: `search`, `look`, `related`, `collection`, `visual_search`, `get`, `save`, `remove`, `moodboard`, `library`, `palette`, `frames`, `health`, `login` e `logout`. O Pinterest funciona sem login. Canais e blocos do [Are.na](./docs/pt-BR/sources.md#arena) abrem sem conta (pronto, na próxima release). Quando o Pinterest renomeia um recurso, o [Hunter](./docs/pt-BR/resilience.md#hunter-e-health) acha o novo sozinho. Um [login](./docs/pt-BR/login.md) opcional, pelo `botticelli login pinterest` ou pela ferramenta `login`, dá pin ids reais e liga o `visual_search`. Instale a [release v0.6.0](https://github.com/vkmtx/botticelli/releases/tag/v0.6.0) baixando `botticelli-0.6.0.tgz` e rodando `npm install -g ./botticelli-0.6.0.tgz`, depois `claude mcp add -s project botticelli -- botticelli`. Veja [Primeiros passos](./docs/pt-BR/getting-started.md#install-as-an-mcp-server). O pacote npm ainda não foi publicado.

<p align="center"><a href="./docs/roadmap.md"><img src="./docs/assets/plates/roadmap.jpg" width="820" alt="Roteiro como um mapa estelar. Pronto: M0 fundação, M1 adaptador do Pinterest, M2 pipeline, M3a biblioteca e cache, M3b servidor MCP, M4 caçador e saúde, M5 login. Próximo: M6 Are.na. Planejado: M7 primeira versão. Depois: Cosmos e mais."></a></p>

<details>
<summary>O mesmo, em texto</summary>

| Marco | O que entrega | Status |
|---|---|---|
| M0 Fundação | Ferramentas de build, CI, tipos de domínio, a interface `Source`, ADRs | pronto |
| M1 Adaptador do Pinterest ([#1](https://github.com/vkmtx/botticelli/issues/1)) | Busca, relacionados, boards, detalhes do pin, `pin.it`, cursores, registro de endpoints com failover | pronto |
| M2 Pipeline ([#2](https://github.com/vkmtx/botticelli/issues/2)) | Filtros, dedupe, paleta, folha numerada, ranking | pronto |
| M3a Biblioteca e cache ([#3](https://github.com/vkmtx/botticelli/issues/3)) | Refs salvas com sidecars, segurança de caminhos, cache em disco | pronto |
| M3b Servidor MCP ([#4](https://github.com/vkmtx/botticelli/issues/4)) | Oito ferramentas, handles de sessão, arquivo de configuração, página de moodboard | pronto |
| M4 Caçador e saúde ([#5](https://github.com/vkmtx/botticelli/issues/5)) | Autorreparo quando o Pinterest muda | pronto |
| M5 Login ([#6](https://github.com/vkmtx/botticelli/issues/6)) | Sessão opcional por arquivo de cookies, pin ids reais, `visual_search` | pronto |
| M6 Are.na ([#7](https://github.com/vkmtx/botticelli/issues/7)) | Uma segunda fonte: canais e blocos, depois busca com conta Premium | canais e blocos prontos, busca planejada |
| M7 Versão ([#8](https://github.com/vkmtx/botticelli/issues/8)) | Pacote `npm`, guia de instalação | planejado |

</details>

Veja o [roteiro](./docs/roadmap.md) para o quadro completo.

## Documentação

Comece em [docs/README.md](./docs/README.md). Os guias:

- [Primeiros passos](./docs/pt-BR/getting-started.md) e [Arquitetura](./docs/pt-BR/architecture.md)
- [Ferramentas](./docs/pt-BR/tools.md), [Fontes](./docs/pt-BR/sources.md) e [Biblioteca e moodboards](./docs/pt-BR/library-and-moodboards.md)
- [Resiliência](./docs/pt-BR/resilience.md), [Login](./docs/pt-BR/login.md) e [Configuração](./docs/pt-BR/configuration.md)
- [Privacidade e termos](./docs/pt-BR/privacy-and-terms.md), [Glossário](./docs/glossary.md) e [Roteiro](./docs/roadmap.md)

Os mesmos guias estão espelhados na [wiki](https://github.com/vkmtx/botticelli/wiki).

Também:

- Linguagem do domínio: [CONTEXT.md](./CONTEXT.md)
- Decisões: [docs/adr](./docs/adr)
- Identidade visual: [docs/brand.md](./docs/brand.md)
- Contribuição: [CONTRIBUTING.md](./CONTRIBUTING.md). Segurança: [SECURITY.md](./SECURITY.md). Mudanças: [CHANGELOG.md](./CHANGELOG.md)

## Aviso

Sem afiliação com o Pinterest. As imagens baixadas servem apenas como referência. Respeite os criadores.

## Licença

[MIT](./LICENSE)
