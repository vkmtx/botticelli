# 0004. Login is optional and opt-in, through a cookie file

Status: accepted (2026-12-02), amended 2026-12-05 (M5) and 2026-12-28. The first amendment replaces the third rule of the Decision. The second changes when a refused file fails calls and what counts as a refused login.

## Context
Some Pinterest capabilities need a logged-in session: visual search, private boards, related pins with real ids that can be chained. Scraping while logged in can get the account restricted.

## Decision
- Anonymous by default. A logged-in session is used only when `BOTTICELLI_PINTEREST_COOKIE_FILE` points to a cookie file, which the user creates outside any chat, preferably from a secondary account.
- The file must not be readable by group or others, or it is refused.
- The cookie is used only for capabilities that need it, or as a fallback when an anonymous call answers 401/412.
- The cookie value never appears in logs, errors or tool output.

## Consequences
- `capabilities()` for Pinterest depends on whether a valid session exists.
- `visual_search` ships only if the logged-in probe works (M5). Otherwise the capability stays false and the reason is documented.

## Amendment (2026-12-05, M5)

A live probe with a logged-in cookie file showed:

- `BaseSearchResource` returns numeric pin ids when logged in. Logged out, it returns anonymous `e1_…` ids that cannot be looked up again.
- `RelatedModulesResource` answers 200 when logged in. Logged out, it answers 412 "Login required."
- `VisualSearchFlashlightUnifiedResource` answers 200 when logged in, with pins and a bookmark, for a whole pin or a cropped region. Logged out, it answers 401.

The original rule ("use the cookie only for capabilities that need it, or after a 401/412") cannot give chained `related`. A search Ref needs a real id, and only a logged-in search returns one. So the rule changes:

- When `BOTTICELLI_PINTEREST_COOKIE_FILE` is set, every Pinterest resource call carries the session. CDN downloads (images, videos) and `pin.it` redirects never carry it.
- If a logged-in call answers 401 or 403, the login is dropped for the rest of the process. The call is then retried anonymously. `visual_search` fails instead, with a message that says to create the file again.
- A file that is set but refused fails every Pinterest call with the reason. The user asked for a login, and going anonymous silently would hide the mistake.
- The permission check runs on macOS and Linux. Windows has no group/other mode bits to check, so the file is not refused there.
- A refused file is read again on the next call, so `chmod 600` takes effect without a restart. `capabilities()` keeps `visualSearch: true` while a file is set, so `visual_search` reaches the file and reports why it was refused.
- Accepted formats: Netscape `cookies.txt`, or one `Cookie` header line. Only `pinterest.com` cookies are kept. The file must hold `_pinterest_sess`.
- `visual_search` takes a pin (a Handle, a link or an id) and an optional crop. It does not take a local image. Uploading a local file would send the user's file to Pinterest, and that path was not probed.

Private boards were not probed in M5. They are not claimed.

## Amendment (2026-12-28)

Two rules of the amendment above change:

- **A refused file no longer fails calls while an earlier login still works.** botticelli now reads a cookie file that changes while its login is in use. If the new file is refused, the login read before it stays in use, and the notice on each tool result and `health` give the reason until the file is fixed. The user is told either way, and failing calls that can still be answered would help nobody. With no working login, a file that is set but refused still fails every Pinterest call with the reason.
- **A `200` can be a refusal too.** Pinterest answered a made-up session with a normal `200`, as if logged out, and set the cookie `_auth=0` (seen live on 2026-12-28). One such answer is not proof, so botticelli asks visual search, which answers only to a login. If visual search refuses the cookies in use, and the ones in the file when they differ, the login is dropped exactly as after a 401 or 403. If only the ones in the file still work, the session goes back to them. A check that gets no clear answer drops nothing.
