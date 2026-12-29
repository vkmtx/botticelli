# 0006. Interactive login opens a browser window, and the cookie never passes through the chat

Status: accepted (2026-12-06). Extends [0004](0004-optional-login.md). Slice 1 (default path, logout, expiry notice, login in health) is built (#49); the browser window (`login` tool and `botticelli login <source>` command) is built (#50).

## Context
ADR 0004 makes login opt-in through a cookie file that the user creates by hand. Doing that is fiddly: export cookies, pick a format, `chmod 600`. When the session expires, Pinterest answers 401/403, botticelli drops the login quietly and goes anonymous, and nothing tells the user to log in again.

## Decision
- **Two entry points, one flow.** An MCP tool `login(source)` and a CLI command `botticelli login <source>` run the same code. The CLI is the way out when the MCP server itself cannot start.
- The flow opens a **visible** Chromium window through the optional playwright-core (ADR 0003), with a profile that belongs to botticelli. The user logs in on the real site. botticelli then writes the cookie file itself, at mode 0600. No secret is typed into, shown in, or returned through the chat.
- **A default path, where the file's presence turns login on.** `login` writes to the user config dir: `~/.config/botticelli/pinterest.cookie` on macOS and Linux (or under `$XDG_CONFIG_HOME`), and `%APPDATA%\botticelli\pinterest.cookie` on Windows. If that file exists, botticelli uses it. `BOTTICELLI_PINTEREST_COOKIE_FILE` still overrides the path. This replaces 0004's rule "only when the env var is set". Login stays opt-in, because the default file exists only after the user ran `login` or put it there. `logout <source>` deletes the default file, and the source goes anonymous at once, with no restart. When `BOTTICELLI_PINTEREST_COOKIE_FILE` is set, `logout` deletes nothing. It answers that the login comes from that variable and that removing it from the MCP config logs out. 0004's rule that a set but refused file fails every call stays as it is, except while an earlier login still works ([0004, amendment of 2026-12-28](0004-optional-login.md#amendment-2026-12-28)).
- **Expiry is announced, never acted on.** When a logged-in call drops the login (401/403, or a `200` given as logged out that visual search confirms, see [0004, amendment of 2026-12-28](0004-optional-login.md#amendment-2026-12-28)), the next tool result carries a notice that names the fix (`login pinterest`). `health` reports the login state and the cookie's expiry date, and warns when it is less than 7 days away. botticelli never opens a window on its own. Only an explicit `login` call or command does.
- MCP elicitation is not used to collect a password. The spec forbids elicitation for sensitive data, and a browser window works in every client.

## Consequences
- 0004's "dropped for the rest of the process" becomes "dropped until a new login". A successful `login` (or a changed cookie file) takes effect on the next call, with no restart.
- The `login` tool blocks while the user is in the window, so it needs a timeout and a clear message when the window is closed without logging in.
