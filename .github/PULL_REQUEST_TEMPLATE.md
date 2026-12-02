## What

<!-- One or two sentences. What does this change? -->

## Why

<!-- The problem it solves. Link the decision (ADR) if there is one. -->

Closes #

## Tests run

<!-- Paste the commands and the result. -->

- [ ] `npm run typecheck`
- [ ] `npm test` (offline, no network)
- [ ] `npm run test:live` (only if a source adapter or endpoint changed)

## Checklist

- [ ] The tests were written first and failed for the right reason
- [ ] No live network in the unit tests (fixtures instead)
- [ ] No native dependency added (ADR 0003)
- [ ] No cookie, token or personal data in the diff
- [ ] Docs touched: <!-- list the pages in docs/, or "none needed" -->
- [ ] `CHANGELOG.md` updated under `[Unreleased]`
- [ ] ADR added or updated, if this is a decision
- [ ] Commit messages follow Conventional Commits with a scope
