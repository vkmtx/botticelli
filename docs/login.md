<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Login

> **Status:** built (M5, #6; default path, `logout`, expiry notice and login state in `health`, #49). Design and probe results: [ADR 0004](./adr/0004-optional-login.md) and [ADR 0006](./adr/0006-interactive-login.md). Probed live on 2026-12-05. The browser window of ADR 0006 is not built yet.

## In one minute

botticelli works logged out and always will. Login is optional and opt-in. To turn it on, put a cookie file you made yourself, outside any chat, at the default path (below). The next Pinterest call uses it, with no restart. `BOTTICELLI_PINTEREST_COOKIE_FILE` points elsewhere and overrides the default. Use a secondary account.

## What login unlocks

| Capability | Logged out | Logged in (probed 2026-12-05) |
|---|---|---|
| Real pin ids in `search` results | No. Ids are anonymous `e1_…` | Yes |
| `related` and `get` on a search result | No. "… is not a pin" | Yes, so `related` can hop again and again |
| `visual_search` (a pin, or a crop of it) | No. Pinterest answers 401 | Yes |
| `RelatedModulesResource` (a second related endpoint) | No. Answers 412 | Yes |

Search, one-hop related from a pin link, public boards and pin details all work without login ([Sources](./sources.md)). Private boards were not tested.

## Make the cookie file

Do this outside any chat. The agent never needs to see the value.

1. Log in to pinterest.com with a **secondary account**. Use a private window or a separate browser profile.
2. Open DevTools (`Cmd+Opt+I` on macOS, `F12` elsewhere), go to **Network** and reload.
3. Click the first request to `www.pinterest.com`. Under **Request Headers**, right-click the `cookie` value and choose **Copy value**.
4. Write it to a file that only you can read, then clear the clipboard:

```sh
mkdir -p ~/.config/botticelli
(umask 077; pbpaste > ~/.config/botticelli/pinterest.cookie)   # Linux: xclip -o / wl-paste
chmod 600 ~/.config/botticelli/pinterest.cookie
pbcopy < /dev/null
```

5. Do not click **Log out** in that window. Logging out ends the session and kills the cookie. Just close the window.

The file can also be a Netscape `cookies.txt`, the format curl and yt-dlp use and that cookie-export extensions write. botticelli detects the format.

## Turn it on

Put the file at the default cookie file. Its presence turns login on:

| System | Default cookie file |
|---|---|
| macOS and Linux | `~/.config/botticelli/pinterest.cookie` (under `$XDG_CONFIG_HOME` when that is set to an absolute path) |
| Windows | `%APPDATA%\botticelli\pinterest.cookie` |

No restart and no config change: botticelli looks for the file on each Pinterest call while it is logged out. When the file is missing, botticelli stays anonymous and nothing fails.

To keep the file somewhere else, set the variable in your MCP server config. It overrides the default cookie file:

```json
{
  "mcpServers": {
    "botticelli": {
      "command": "botticelli",
      "env": { "BOTTICELLI_PINTEREST_COOKIE_FILE": "/Users/you/.config/botticelli/pinterest.cookie" }
    }
  }
}
```

Use an absolute path; `~` is not expanded inside JSON. Restart the agent after you add or change the variable.

## How it works

- The file is read on the first Pinterest call. A refused file is read again on the next call, so a fix takes effect without a restart.
- A file at the default path is checked on every call while botticelli is logged out, so a file you add later is picked up at once.
- botticelli keeps only `pinterest.com` cookies, skips expired ones and requires `_pinterest_sess`.
- Every Pinterest resource call then carries the session. Image and video downloads from the CDN never carry it.
- If Pinterest refuses the session (401 or 403), botticelli drops it and carries on anonymously. `visual_search` then fails with a message that says to make the file again. Every tool result then carries a `Notice:` line that says the session expired and names the file, until the login comes back.
- The login comes back when the file changes: botticelli reads the file again on the next call and uses it when its content or modification time differs from the one that expired. The same expired file keeps botticelli anonymous.
- `health` shows the login: whether it is on, where it comes from (`default` or `env`), the file path, the expiry date of the session cookie when the file carries one, and a warning when the session expires in less than 7 days. It never shows the cookie ([`health`](./tools.md#health)).
- If the file is set but refused, every Pinterest call fails and the message gives the reason. botticelli does not fall back to anonymous silently.

## Log out

Two ways, the same effect:

- the tool `logout` with `{"source":"pinterest"}` ([`logout`](./tools.md#logout));
- the command `botticelli logout pinterest`, which also works when the MCP server cannot start.

Logout deletes the default cookie file and nothing else, and botticelli is anonymous from the next call, with no restart. It deletes only the exact file at the default path. A symlink there is removed, never its target. If no file is there, it says so.

With `BOTTICELLI_PINTEREST_COOKIE_FILE` set, logout deletes nothing. It answers that the login comes from that variable; remove the variable from the MCP config to log out. Logging out here does not end the session on Pinterest. To revoke it, log out on pinterest.com.

## Security promises

- The cookie value never appears in logs, errors or tool output. Tests check this.
- The value is read from disk. It never passes through the MCP tools.
- On macOS and Linux, a file readable by group or others is refused.
- A file over 64 KB is refused.
- Logout deletes one path: the default cookie file. Never a folder, never a path you pass in, never the file of the environment variable.
- The M5 pull request went through a security review.

## Use a secondary account

Scraping while logged in can get the account restricted. Use an account you can lose, not your main Pinterest account.

## Troubleshooting / FAQ

**Do I need to log in?** No. Everything except `visual_search` and chaining `related` from search results works without it.

**How do I log out?** Call the `logout` tool or run `botticelli logout pinterest` ([Log out](#log-out)).

**Where do I paste my cookie?** Into the file, never into a chat. If you pasted a cookie into a chat or an issue, log out of that session on Pinterest to revoke it, then make a new file.

**"… can be read by other users".** Run `chmod 600` on the file. The next call reads it again; no restart needed.

**"… has no live _pinterest_sess cookie".** You copied the cookies of a logged-out page, or of another site. Log in and copy them again.

**`visual_search` says the login was refused.** The session expired or was logged out. Replace the cookie file with a fresh export. botticelli reads it again on the next call; no restart needed.

**A `Notice:` line says the Pinterest session expired.** Same fix: write a fresh cookie file at the path the notice names. The notice stays on every tool result until botticelli reads a changed file.

**How long does the cookie last?** The `_pinterest_sess` cookie measured on 2026-12-05 had about a year left. Logging out ends it sooner.

**Can the agent log in for me?** No. That is by design.
