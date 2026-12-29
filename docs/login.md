<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Login

> **Status:** built (M5, #6; default path, `logout`, expiry notice and login state in `health`, #49; the `login` browser window, #50). Design and probe results: [ADR 0004](./adr/0004-optional-login.md) and [ADR 0006](./adr/0006-interactive-login.md). Probed live on 2026-12-05.

## In one minute

botticelli works logged out and always will. Login is optional and opt-in. To turn it on, run `botticelli login pinterest` in a terminal, or ask your agent to call the `login` tool. A browser window opens on Pinterest's own login page. You log in there, and botticelli saves the session itself at the default path ([Log in](#log-in)). The next Pinterest call uses it, with no restart. If no browser is available, [make the cookie file by hand](#make-the-cookie-file-by-hand-fallback). `BOTTICELLI_PINTEREST_COOKIE_FILE` points elsewhere and overrides the default. Use a secondary account.

## What login unlocks

| Capability | Logged out | Logged in (probed 2026-12-05) |
|---|---|---|
| Real pin ids in `search` results | No. Ids are anonymous `e1_…` | Yes |
| `related` on a search result | No. "… has no page of its own to look up" | Yes, so `related` can hop again and again |
| `visual_search` (a pin, or a crop of it) | No. Pinterest answers 401 | Yes |
| `RelatedModulesResource` (a second related endpoint) | No. Answers 412 | Yes |

Search, one-hop related from a pin link, public boards and pin details all work without login ([Sources](./sources.md)). Private boards were not tested.

## Log in

Two ways, the same flow:

- the command `botticelli login pinterest` in a terminal, which also works when the MCP server cannot start;
- the tool `login` with `{"source":"pinterest"}` ([`login`](./tools.md#login)).

What happens:

1. botticelli opens a Chromium window, with a fresh profile of its own (never your Chrome profile), on Pinterest's own login page. It needs Google Chrome, a Chromium from `npx playwright install chromium`, or `BOTTICELLI_CHROME` pointing at a Chrome or Chromium executable ([browser launch order](./resilience.md#browser-launch-order)).
2. You log in there, with a **secondary account**. You can use a password or a social login. The password goes only into Pinterest's page.
3. botticelli checks that the login works, closes the window and writes the cookie file at mode 0600. It keeps only the cookies of `pinterest.com`, `www.pinterest.com` and the regional `xx.pinterest.com` hosts (such as `br.pinterest.com`): botticelli sends the login only to `www.pinterest.com`, so a cookie of another domain, including another Pinterest TLD such as `pinterest.fr`, is never written. It writes to the default cookie file, or to the path of `BOTTICELLI_PINTEREST_COOKIE_FILE` when you set it.
4. The reply names the file and the date the session expires. It never shows a cookie. The next Pinterest call uses the login, with no restart.

If you close the window before logging in, the login is cancelled and nothing is saved. If the MCP client cancels the `login` call (or gives up on it after its own tool timeout), botticelli closes the window and saves nothing, and the next `login` is accepted at once. If nothing happens in 5 minutes, it times out and nothing is saved either; the message names the real wait. Run `login` again. If Pinterest never answers botticelli's check before then (its endpoint may have changed), the reply says it could not confirm the login instead, and nothing is saved: run `health`, then `login` again. When a browser cannot be found, the message says how to install one, or to make the file by hand.

While the window is open, the `login` tool sends an MCP progress notification about every 10 seconds when the client asked for progress (a `progressToken`), so a client that resets its timeout on progress keeps waiting.

From a terminal the command prints `A browser window is opening: log in to pinterest there. botticelli waits up to 5 minutes.` and then the reply. It exits 0 on success, 1 on a failure and 2 for a Source id it does not know.

The same flow logs you in again when the session expires: the notice that says the session expired names `login pinterest` as the fix.

## Make the cookie file by hand (fallback)

Use this when no browser is available for the window above. Do this outside any chat. The agent never needs to see the value.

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
- Every Pinterest resource call then carries the session. Image and video downloads from the CDN never carry it. The session goes only to `pinterest.com`, `www.pinterest.com` and the regional `xx.pinterest.com` hosts: a redirect anywhere else is not followed.
- Pinterest can also answer a session it does not accept with a normal `200`, as if logged out, and mark the answer with the cookie `_auth=0` (seen on 2026-12-28 with an invalid session). botticelli then asks visual search, which answers only to a login, and treats the session as refused only when visual search refuses it too. It asks with the cookies in use, which Pinterest may have renewed since the file was read. If those are refused, it asks with the ones in the file, and goes back to them when they still work. If visual search does not refuse the session, the login stays, and it is not asked about again for 5 minutes.
- If Pinterest refuses the session (401 or 403, or the answer above), botticelli drops it and carries on anonymously. `visual_search` then fails with a message that says it needs a login. Every tool result then carries a `Notice:` line that says the session expired, says to run `login pinterest` (in a terminal: `botticelli login pinterest`) or to replace the file, and names the file, until the login comes back.
- While the login works, botticelli also notices a changed file and uses the new login from the next call, with no restart. If the new file is refused, the login read before it stays in use, and every tool result and `health` say why, until the file is fixed. If you delete the file of `BOTTICELLI_PINTEREST_COOKIE_FILE`, the login stays until the server restarts.
- The login comes back when the file changes: botticelli reads the file again on the next call and uses it when its content or modification time differs from the one that expired. The same expired file keeps botticelli anonymous.
- `health` shows the login: whether it is on, where it comes from (`default` or `env`), the file path, the expiry date of the session cookie when the file carries one, and a warning when the session expires in less than 7 days. It never shows the cookie ([`health`](./tools.md#health)).
- If the file is set but refused and no earlier login is in use, every Pinterest call fails and the message gives the reason. botticelli does not fall back to anonymous silently.

## Log out

Two ways, the same effect:

- the tool `logout` with `{"source":"pinterest"}` ([`logout`](./tools.md#logout));
- the command `botticelli logout pinterest`, which also works when the MCP server cannot start.

Logout deletes the default cookie file and nothing else, and botticelli is anonymous from the next call, with no restart. It deletes only the exact file at the default path. A symlink there is removed, never its target. If no file is there, it says so.

With `BOTTICELLI_PINTEREST_COOKIE_FILE` set, logout deletes nothing. It answers that the login comes from that variable; remove the variable from the MCP config to log out. Logging out here does not end the session on Pinterest. To revoke it, log out on pinterest.com.

## Security promises

- The cookie value never appears in logs, errors or tool output. Tests check this.
- The password goes only into Pinterest's own page in the window. botticelli never asks for it, and no password field exists in the chat or in the tools (MCP elicitation is not used).
- `login` keeps only `pinterest.com` cookies. Cookies of other sites that the window sees, such as a Google login, are dropped.
- The window is a Chromium with its sandbox on and a fresh profile of its own. botticelli never opens your own Chrome profile.
- The cookie file is written to a temporary file in the same folder at mode 0600, then renamed over the target, so a half-written file never sits at the path and a symlink there is replaced, never written through.
- The value is read from disk or taken from the window by botticelli. It never passes through the MCP tools.
- On macOS and Linux, a file readable by group or others is refused.
- A file over 64 KB is refused.
- Logout deletes one path: the default cookie file. Never a folder, never a path you pass in, never the file of the environment variable.
- The M5 pull request went through a security review. So did the `login` window.

## Use a secondary account

Scraping while logged in can get the account restricted. Use an account you can lose, not your main Pinterest account.

## Troubleshooting / FAQ

**Do I need to log in?** No. Everything except `visual_search` and chaining `related` from search results works without it.

**How do I log in?** Run `botticelli login pinterest`, or ask your agent to call the `login` tool ([Log in](#log-in)).

**The window never opens, or the message says there is no browser.** Install Google Chrome, run `npx playwright install chromium`, or set `BOTTICELLI_CHROME` to a Chrome or Chromium executable. Or [make the cookie file by hand](#make-the-cookie-file-by-hand-fallback).

**I closed the window and nothing was saved.** That is a cancelled login. Run `login` again and finish the login in the window.

**How do I log out?** Call the `logout` tool or run `botticelli logout pinterest` ([Log out](#log-out)).

**Where do I paste my cookie?** Into the file, never into a chat. If you pasted a cookie into a chat or an issue, log out of that session on Pinterest to revoke it, then make a new file.

**"… can be read by other users".** Run `chmod 600` on the file. The next call reads it again; no restart needed.

**"… has no live _pinterest_sess cookie".** You copied the cookies of a logged-out page, or of another site. Log in and copy them again.

**`visual_search` says the login was refused.** The session expired or was logged out. Run `botticelli login pinterest` again, or replace the cookie file with a fresh export. botticelli reads it again on the next call; no restart needed.

**A `Notice:` line says the Pinterest session expired.** Same fix: run `login pinterest` (in a terminal, `botticelli login pinterest`), or write a fresh cookie file at the path the notice names. The notice stays on every tool result until botticelli reads a changed file.

**How long does the cookie last?** The `_pinterest_sess` cookie measured on 2026-12-05 had about a year left. Logging out ends it sooner.

**Can the agent log in for me?** It can open the window, with the `login` tool. It cannot type the password: you log in on Pinterest's own page and the agent never sees the password or the cookie. That is by design.
