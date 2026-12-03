<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Install

> **Status:** v0.1.0 is released on GitHub only. There is no npm package yet, so there is no `npx botticelli`. You install from the release tarball or from a clone. The client settings below were checked against each client's own docs on 2026-12-02. Clients change their settings often, so if one does not match, follow the client's docs and keep the same `command`.

## In one minute

You need Node 22.19 or newer. Download the release file, install it with `npm install -g`, and add one entry to your agent's MCP settings. The command is always `botticelli` and it needs no arguments. Then ask the agent for a search. [Getting started](./getting-started.md) shows the first session.

## Requirements

- Node.js `22.19.0` or newer. Check with `node --version`. CI runs Node 22 and 24.
- Network access to `www.pinterest.com`, `pin.it` and `*.pinimg.com`. Nothing else is contacted ([Privacy and terms](./privacy-and-terms.md#what-is-sent-where)).

## Install the server

### From the release

Download the tarball from the [v0.1.0 release](https://github.com/vkmtx/botticelli/releases/tag/v0.1.0), then install it. This puts a `botticelli` command on your PATH.

```sh
curl -fLO https://github.com/vkmtx/botticelli/releases/download/v0.1.0/botticelli-0.1.0.tgz
npm install -g ./botticelli-0.1.0.tgz
```

Download the file first. npm 12 refuses to install a tarball straight from a URL unless you pass `--allow-remote=all`. Installing the local file works with npm 10, 11 and 12. You can delete the tarball after the install.

On Windows PowerShell, download with:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri https://github.com/vkmtx/botticelli/releases/download/v0.1.0/botticelli-0.1.0.tgz -OutFile botticelli-0.1.0.tgz
npm install -g ./botticelli-0.1.0.tgz
```

Check the command:

```sh
command -v botticelli     # macOS, Linux
where botticelli          # Windows
```

It prints the path of the installed command. The server has no options. Run by hand, it waits silently for an MCP client (stop it with `Ctrl+C`). If the check finds nothing, your global npm folder is not on your PATH (`npm prefix -g` shows it).

### From a clone

Use this to try the latest code or to work on botticelli.

```sh
git clone https://github.com/vkmtx/botticelli.git
cd botticelli
npm ci
npm run build
npm install -g .
```

To skip the global install, set `command` to `node` and `args` to `["/absolute/path/to/botticelli/dist/server/index.js"]` in your client.

## The one configuration

Every client below takes the same entry. This is the standard form:

```json
{
  "mcpServers": {
    "botticelli": {
      "command": "botticelli"
    }
  }
}
```

The differences are the file it goes in, the key name in some clients, and whether the client sets the working directory. Read the next section before the per-client steps.

## Where the server starts matters

The server uses the folder it starts in. That folder holds your Library (`refs/`) and your optional `botticelli.config.json` ([Configuration](./configuration.md#project-config-file-botticelliconfigjson)). The server does not search parent folders.

| Client | Starts the server in | What to do |
|---|---|---|
| Claude Code | the folder you started `claude` in | Start Claude Code from your project |
| VS Code | your workspace folder (the `cwd` field defaults to it) | Nothing |
| Codex CLI | set it with `cwd` in the config | Add `cwd = "/path/to/project"` |
| Claude Desktop, Cursor, Windsurf | not set by the config format | Use the wrapper below |

For a client with no working-directory setting, run the server through a shell that changes folder first. On macOS and Linux:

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

On Windows, use `"command": "cmd"` and `"args": ["/c", "cd /d C:\\path\\to\\project && botticelli"]`.

Without any of this, the Library lands at `refs/` inside whatever folder the client picked. That can be a folder you cannot write to, and then `save` fails with a permission error. To keep the Library somewhere fixed, put a `botticelli.config.json` with an absolute `library` path in the folder the wrapper changes to ([Configuration](./configuration.md#project-config-file-botticelliconfigjson)).

<!-- ORCHESTRATOR (não verifiquei): the working directory that Claude Desktop, Cursor and Windsurf give a stdio server is not stated in their docs as of 2026-12-02, so the page says "not set by the config format" and gives the wrapper. The sh -c wrapper was tested with the MCP SDK client (cwd "/" -> server read botticelli.config.json from the folder named in the wrapper). The Windows cmd wrapper was NOT run. -->

## Claude Code

From your project folder:

```sh
claude mcp add -s project botticelli -- botticelli
```

`-s project` writes the server into `.mcp.json` at the project root, so everyone who opens the project gets it. The `--` separates Claude's options from the command. Use `-s user` to have it in every project, or leave `-s` out to keep it to you in this project. Claude Code asks you to approve a project server the first time you start it there.

Check it: run `claude mcp list`, or type `/mcp` inside a session. You should see `botticelli` connected.

## Claude Desktop

Open the Claude menu, then Settings, then Developer, then Edit Config. This opens `claude_desktop_config.json`:

| System | Path |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

Add the [standard configuration](#the-one-configuration), with the [wrapper](#where-the-server-starts-matters) if you want a fixed project folder. Quit Claude Desktop completely and start it again. Then open the connectors menu under the message box: `botticelli` should be listed with its tools.

If it fails, check the JSON for a trailing comma. A desktop app may not share your terminal's PATH. If `botticelli` is not found, put its full path in `command`.

<!-- ORCHESTRATOR: Linux path comes from the MCP docs page "Connect to local MCP servers" (modelcontextprotocol.io); Anthropic ships no Linux Claude Desktop, não verifiquei that the path is used in practice. The PATH remark is general stdio-client behaviour, não verifiquei it on Claude Desktop. -->

## Cursor

Put the [standard configuration](#the-one-configuration) in one of these files:

- `.cursor/mcp.json` in your project, for this project only.
- `~/.cursor/mcp.json`, for every project.

Restart Cursor, then open its MCP settings and check that `botticelli` shows its tools. For a fixed project folder use the [wrapper](#where-the-server-starts-matters). Cursor expands `${workspaceFolder}` in `command` and `args`, so inside the wrapper you can write `cd ${workspaceFolder} && exec botticelli`.

<!-- ORCHESTRATOR: .cursor/mcp.json, ~/.cursor/mcp.json, the mcpServers shape and ${workspaceFolder} are from cursor.com/docs/context/mcp fetched 2026-12-02. That page was served under a different product name ("SpaceXSI Docs" / "Grok Build") and its stdio table lists "type":"stdio" as required while its own examples omit it. I kept the standard config without "type". Não verifiquei in a running Cursor. -->

## VS Code

Create `.vscode/mcp.json` in your workspace. This file uses `servers`, not `mcpServers`, and wants a `type`:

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

VS Code starts the server in your workspace folder, so the Library lands in your project. Open the Command Palette, run **MCP: List Servers** and start `botticelli` if it is stopped.

VS Code's own docs now call `.vscode/mcp.json` the format of a deprecated harness. They point new setups to a workspace-root `.mcp.json` that uses the standard `mcpServers` entry, behind an experimental setting (`chat.mcp.workspaceRootConfig.enabled`). If the server does not show up from `.vscode/mcp.json` in your version, try that file with the [standard configuration](#the-one-configuration).

<!-- ORCHESTRATOR: from code.visualstudio.com/docs/agents/reference/mcp-configuration (fetched 2026-12-02). That page marks the .vscode/mcp.json "servers" format as the deprecated Local harness format and recommends .mcp.json + mcpServers (experimental setting) or ~/.copilot/mcp-config.json. The task asked for .vscode/mcp.json, so it leads; the note covers the newer path. Não verifiquei in a running VS Code. -->

## Codex CLI

Add this to `~/.codex/config.toml`, or to `.codex/config.toml` in a trusted project:

```toml
[mcp_servers.botticelli]
command = "botticelli"
```

To pin the working folder, add `cwd`:

```toml
[mcp_servers.botticelli]
command = "botticelli"
cwd = "/absolute/path/to/project"
```

Or let Codex write it: `codex mcp add botticelli -- botticelli`. Run `codex mcp list` to check.

## Windsurf

In Cascade, open the MCP menu and choose **Open MCP config file**. That opens `mcp_config.json`. Add the [standard configuration](#the-one-configuration) (with the [wrapper](#where-the-server-starts-matters) for a fixed folder), save, and press the refresh button in the MCP menu.

Use the menu action instead of a path. Windsurf has moved this file between versions (older ones used `~/.codeium/windsurf/mcp_config.json`, current docs name `~/.config/devin/mcp_config.json` on macOS and Linux and `%AppData%/devin/mcp_config.json` on Windows).

<!-- ORCHESTRATOR: from docs.windsurf.com/plugins/cascade/mcp (fetched 2026-12-02): the "Open MCP config file" action, mcp_config.json with an mcpServers object, and the two paths above. The older docs.windsurf.com/windsurf/cascade/mcp URL now redirects to the Devin docs. Não verifiquei in a running Windsurf. -->

## Check that it works

1. List the tools. In Claude Code run `/mcp`. In other clients open their MCP or tools panel. You should see `botticelli` with eight tools: `search`, `look`, `related`, `collection`, `get`, `palette`, `save` and `moodboard`.
2. Ask the agent: "Search for brutalist poster typography with botticelli, and show me the sheet." You should get a numbered contact Sheet.

From a clone, `node scripts/e2e.mjs --list` prints the tool names without a client and without network. Without `--list` it runs a full search, look, save and moodboard against live Pinterest in a temporary folder.

If the server does not appear, see [Troubleshooting](./troubleshooting.md#the-agent-does-not-list-botticelli).

## Uninstall

```sh
npm uninstall -g botticelli
```

Then remove the `botticelli` entry from your client's settings (`claude mcp remove botticelli` in Claude Code). Your Library (`refs/`) is yours and is not touched. The cache (`~/.cache/botticelli`) and learned endpoints (`~/.config/botticelli/endpoints.json`) are safe to delete.

## Troubleshooting / FAQ

**`npm error code EALLOWREMOTE`.** You passed a tarball URL to npm 12. Download the file first and install the local file. See [Troubleshooting](./troubleshooting.md#npm-ealloweremote).

**`curl` on Windows fails or hangs.** Use `Invoke-WebRequest` as shown above. See [Troubleshooting](./troubleshooting.md#windows-curl).

More answers are in the [FAQ](./faq.md).
