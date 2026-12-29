# Security policy

> **Status:** botticelli is under construction. v0.6.0 is released on GitHub. The npm package is not published yet. Fixes land on `dev` and ship in the next release.

## Supported versions

| Version | Supported |
|---|---|
| 0.6.x (the latest release, on `main`) | yes |
| `dev` | yes, as the next release |
| anything older | no |

The latest release is [v0.6.0](https://github.com/vkmtx/botticelli/releases/tag/v0.6.0), a tarball on GitHub. There is no npm package yet (M7, [#8](https://github.com/vkmtx/botticelli/issues/8)). While botticelli is 0.x, only the newest minor version is supported.

## Reporting a vulnerability

Do not open a public issue for a vulnerability. Report it privately through a GitHub Security Advisory:

<https://github.com/vkmtx/botticelli/security/advisories/new>

Include what you found, how to reproduce it, and what it affects. You will get an answer from the maintainer, [@vkmtx](https://github.com/vkmtx). Please allow reasonable time to fix before you disclose.

Never include a real cookie, token or personal data in a report. Use a placeholder.

## Scope

In scope:

- **Path traversal and symlink escapes.** Anything that makes the Library (`src/library/`) or the cache (`src/cache/`) read or write outside its folder, overwrite a file, or follow a symlink.
- **SSRF through image hosts.** Anything that makes `fetchImage`, `fetchVideo` or a `pin.it` short-link hop request a host other than the allowed ones (`*.pinimg.com` over HTTPS, `pin.it`, Pinterest hosts, `images.are.na` and `d2w9rnfcy7mm78.cloudfront.net` over HTTPS), follow a redirect off those hosts, or use a non-HTTPS URL.
- **Cookie or token leakage.** Any place a cookie, token or session value reaches a log, an error message, a tool result, a file or a request to the wrong host. This covers the Pinterest login (M5) and the planned Are.na token (M6).
- **Unsafe decoding.** Crafted images that exhaust memory or crash the process despite the size guards in `src/pipeline/image.ts`.
- **Command execution.** botticelli runs no shell. Any way to make it run one is a vulnerability.

Out of scope:

- Pinterest changing or blocking its endpoints. That is a bug, not a vulnerability: open a "source broken" issue.
- The fact that botticelli reads Pinterest's web resources instead of an official API. This is a documented decision ([ADR 0002](./docs/adr/0002-scraping-and-terms.md)).
- Account restrictions caused by using a logged-in session.
- Issues that need an attacker who already controls your machine or your `~/.config` and `~/.cache`.

## What to expect

- Acknowledgement of the report.
- A fix on `dev` with a test that failed before the fix.
- A credit in the advisory and the changelog, if you want one.

See also [Privacy and terms](./docs/privacy-and-terms.md).
