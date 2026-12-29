<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Install

> **Status:** built (M3b, #4). v0.6.0 is released on GitHub only. There is no npm package yet, so there is no `npx botticelli`. You install from the release tarball or from a clone. The client settings below were checked against each client's own docs on 2026-12-02. Only Claude Code was tested with a running client; the others are not verified in the app itself, and the Windows entry with full paths is not verified on Windows. Clients change their settings often, so if one does not match, follow the client's docs and keep the same `command`.

## In one minute

You need Node 22.19 or newer. Download the release file, install it with `npm install -g`, and add one entry to your agent's MCP settings. The command is always `botticelli` and it needs no arguments. Then ask the agent for a search. [Getting started](./getting-started.md) shows the first session.

## Requirements

- Node.js `22.19.0` or newer. Check with `node --version`. CI runs Node 22 and 24.
- Network access to `www.pinterest.com`, `pin.it` and `*.pinimg.com` for Pinterest, and to `api.are.na`, `images.are.na` and `d2w9rnfcy7mm78.cloudfront.net` for Are.na. Nothing else is contacted ([Privacy and terms](./privacy-and-terms.md#what-is-sent-where)).

## Install the server

### From the release

Download the tarball from the [v0.6.0 release](https://github.com/vkmtx/botticelli/releases/tag/v0.6.0), check it, then install it.

```sh
curl -fLO https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz
```

On Windows PowerShell, download with:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz -OutFile botticelli-0.6.0.tgz
```

Verify the download before you install it. This step is optional and recommended. It needs the [GitHub CLI](https://cli.github.com/), signed in (`gh auth login`):

```sh
gh attestation verify botticelli-0.6.0.tgz -R vkmtx/botticelli
```

It checks that the file is exactly one that a GitHub Actions workflow of this repository built and signed. If verification fails, do not install the file.

Then install it. This puts a `botticelli` command on your PATH.

```sh
npm install -g ./botticelli-0.6.0.tgz
```

Download the file first. npm 12 refuses to install a tarball straight from a URL unless you pass `--allow-remote=all`. Installing the local file works with npm 10, 11 and 12. You can delete the tarball after the install.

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
| Claude Desktop, Cursor, Windsurf | not set by the config format | macOS and Linux: use the wrapper below. Windows: use the entry with full paths below |

For a client with no working-directory setting, tell it where the project is. On macOS and Linux, run the server through a shell that changes folder first:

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

On Windows, use full paths and no shell, because `cmd` looks for programs in the current folder before PATH. This entry names every file in full, so no program is looked up by name:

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

To get your own paths, open a new terminal in your home folder, not in a project. `where.exe node` prints the first one. `npm root -g` prints the folder that holds `botticelli\dist\server\index.js`. Use these two files and not `botticelli.cmd`, which looks `node` up by name. With this entry the server still starts in the folder the client picks, so it does not read the `botticelli.config.json` of the project.

Without any of this, the Library lands at `refs/` inside whatever folder the client picked. That can be a folder you cannot write to, and then `save` fails with a permission error. To keep the Library somewhere fixed, set `BOTTICELLI_LIBRARY` to an absolute path in the client's `env` for the server; a `library` in `botticelli.config.json` must stay inside the folder the server runs in ([Configuration](./configuration.md#environment-variables-built)).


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

Add the [standard configuration](#the-one-configuration), with the [wrapper or the Windows entry](#where-the-server-starts-matters) if you want a fixed project folder. Quit Claude Desktop completely and start it again. Then open the connectors menu under the message box: `botticelli` should be listed with its tools.

If it fails, check the JSON for a trailing comma. A desktop app may not share your terminal's PATH. If `botticelli` is not found, put its full path in `command` (on Windows, use the [entry with full paths](#where-the-server-starts-matters)).


## Cursor

Put the [standard configuration](#the-one-configuration) in one of these files:

- `.cursor/mcp.json` in your project, for this project only.
- `~/.cursor/mcp.json`, for every project.

Restart Cursor, then open its MCP settings and check that `botticelli` shows its tools. For a fixed project folder use the [wrapper or the Windows entry](#where-the-server-starts-matters). Cursor expands `${workspaceFolder}` in `command` and `args`, so inside the macOS and Linux wrapper you can write `cd ${workspaceFolder} && exec botticelli`.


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

In Cascade, open the MCP menu and choose **Open MCP config file**. That opens `mcp_config.json`. Add the [standard configuration](#the-one-configuration) (with the [wrapper or the Windows entry](#where-the-server-starts-matters) for a fixed folder), save, and press the refresh button in the MCP menu.

Use the menu action instead of a path. Windsurf has moved this file between versions (older ones used `~/.codeium/windsurf/mcp_config.json`, current docs name `~/.config/devin/mcp_config.json` on macOS and Linux and `%AppData%/devin/mcp_config.json` on Windows).


## Check that it works

1. List the tools. In Claude Code run `/mcp`. In other clients open their MCP or tools panel. You should see `botticelli` with fifteen tools: `search`, `look`, `related`, `collection`, `visual_search`, `get`, `palette`, `frames`, `save`, `remove`, `moodboard`, `library`, `health`, `login` and `logout`.
2. Ask the agent: "Search for brutalist poster typography with botticelli, and show me the sheet." You should get a numbered contact Sheet.

From a clone, `node scripts/e2e.mjs --list` prints the tool names without a client and without network. Without `--list` it runs a full search, look, save and moodboard against live Pinterest in a temporary folder.

If the server does not appear, see [Troubleshooting](./troubleshooting.md#the-agent-does-not-list-botticelli).

## Uninstall

```sh
npm uninstall -g botticelli
```

Then remove the `botticelli` entry from your client's settings (`claude mcp remove botticelli` in Claude Code). Your Library (`refs/`) is yours and is not touched. The cache (`~/.cache/botticelli`) and learned endpoints (`~/.config/botticelli/endpoints.json`) are safe to delete.

## Troubleshooting / FAQ

**`npm error code EALLOWREMOTE`.** You passed a tarball URL to npm 12. Download the file first and install the local file. See [Troubleshooting](./troubleshooting.md#npm-eallowremote).

**`curl` on Windows fails or hangs.** Use `Invoke-WebRequest` as shown above. See [Troubleshooting](./troubleshooting.md#windows-curl).

More answers are in the [FAQ](./faq.md).
