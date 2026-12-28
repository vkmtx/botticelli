<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Releasing

> **Status:** built (M8, #9). A release goes out as a GitHub release with a tarball. v0.1.0 was made this way. Publishing to npm is planned (M7, [#8](https://github.com/vkmtx/botticelli/issues/8)). This page is for the maintainer.

## In one minute

Move the changelog entries under a new version, bump `package.json`, merge to `dev`, merge `dev` into `main` with a merge commit, then push a `vX.Y.Z` tag on `main`. The `release` workflow builds the tarball and creates the GitHub release. After that, fix the release notes if needed, sync the wiki and redraw the roadmap chart.

## Before you start

- You have write access to the repo and `gh` is logged in.
- CI is green on `dev` (typecheck, lint, test, build and `npm pack --dry-run` on Node 22, 22.19 and 24).
- Every change since the last release has an entry under `## [Unreleased]` in `CHANGELOG.md`.
- Immutable releases are on. This is the owner's setting: repository **Settings**, section **Releases**, **Enable release immutability**. It only covers releases published after it is on, so turn it on before you push the tag. A published release then keeps its files and its tag: they cannot be replaced or moved. The title and the notes can still be edited ([GitHub docs](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases), checked 2026-12-28).

## Pick the version

botticelli follows [semver](https://semver.org/). While it is 0.x:

- A new feature raises the minor number: `0.1.0` to `0.2.0`.
- A fix raises the patch number: `0.1.0` to `0.1.1`.
- A breaking change is allowed in 0.x. It is written in the changelog, and it raises the minor number.

## Steps

### 1. Prepare the release on a branch

Branch from `dev`, for example `chore/release-0.2.0`.

**CHANGELOG.md.** Keep an empty `## [Unreleased]` section on top. Put the entries below a new heading with the version and the date:

```md
## [Unreleased]

## [0.2.0] - 2026-12-20

### Added
- …
```

At the bottom, point `[Unreleased]` at the new tag and add a compare link for the new version:

```md
[Unreleased]: https://github.com/vkmtx/botticelli/compare/v0.2.0...dev
[0.2.0]: https://github.com/vkmtx/botticelli/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/vkmtx/botticelli/releases/tag/v0.1.0
```

The heading must start with exactly `## [0.2.0]`. The workflow finds the notes by that text. The notes end at the next `## [` heading.

**package.json.** Set the version. This also updates `package-lock.json` and makes no commit or tag:

```sh
npm version 0.2.0 --no-git-tag-version
```

**Check it locally:**

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build && npm pack --dry-run
```

Commit with `chore(release): v0.2.0`.

### 2. Pull request into `dev`

Open a pull request from the release branch to `dev` and merge it when CI is green.

### 3. Pull request from `dev` to `main`

Open a pull request from `dev` to `main`. **Merge it with a merge commit**, not a squash. A squash gives `main` commits that `dev` does not have, and the next release pull request would show them as conflicts. The repo allows merge commits and squash merges, and no rebase merges.

### 4. Tag `main` and push the tag

```sh
git switch main
git pull
git tag -a v0.2.0 -m "botticelli v0.2.0"
git push origin v0.2.0
```

Tag the merge commit on `main`. The tag must be `v` plus the `version` in `package.json`. Pushing a tag that starts with `v` starts the `release` workflow.

### 5. Watch the workflow

`.github/workflows/release.yml` runs on the tag. It:

1. Checks that the tag matches `package.json`. If not, it stops.
2. Runs `npm ci`, `npm run typecheck`, `npm test` and `npm run build`.
3. Packs the tarball with `npm pack`.
4. Makes a CycloneDX SBOM (`botticelli.cdx.json`) and attests the build provenance of the tarball and the SBOM.
5. Cuts the notes from the `## [X.Y.Z]` section of `CHANGELOG.md`. It stops if the section is missing or empty.
6. Creates the GitHub release `botticelli vX.Y.Z` with the tarball and the SBOM attached.

```sh
gh run watch -R vkmtx/botticelli
```

If the workflow fails before it creates the release, fix the cause. Then delete the tag (`git push origin :refs/tags/v0.2.0`, and `git tag -d v0.2.0`) and tag again. A tag whose release exists is not moved: make a patch release instead.

### 6. Verify the tarball

Anyone can check where the tarball came from:

```sh
gh release download v0.2.0 -R vkmtx/botticelli -p 'botticelli-0.2.0.tgz'
gh attestation verify botticelli-0.2.0.tgz -R vkmtx/botticelli
```

The command checks the file against the attestation that the workflow signed for this repo. Run it once for each release.

What a user installs is not exactly what CI tested. The tarball declares version ranges and carries no lockfile, so `npm install` resolves the dependencies on the day of the install and can pick newer compatible versions. The SBOM on the release (`botticelli.cdx.json`) lists the production dependencies that the release build installed from `package-lock.json`, the optional `playwright-core` included. It describes the tree the release was built and tested with, not the tree on a given machine. `npm ls -g --all` shows what one machine has.

### 7. Fix the release notes

The notes come from the changelog only. The v0.1.0 release has an `## Install` block on top, so do the same for the new one. Copy that block from the previous release, change the version, and edit:

```sh
gh release view v0.2.0 -R vkmtx/botticelli --json body -q .body > notes.md
# add the Install block at the top: curl the tarball, npm install -g ./botticelli-0.2.0.tgz, claude mcp add …
gh release edit v0.2.0 -R vkmtx/botticelli --notes-file notes.md
```

Keep the install lines the same as [Getting started](./getting-started.md#install-as-an-mcp-server). Download the tarball first, then install the local file.

### 8. Sync the wiki

`docs/` is the source of truth. Never edit the wiki by hand.

```sh
git clone https://github.com/vkmtx/botticelli.wiki.git ../botticelli.wiki   # once
npm run wiki:check
npm run wiki:sync -- ../botticelli.wiki
cd ../botticelli.wiki && git add -A && git commit -m "sync docs" && git push
```

`npm run wiki:check` validates every internal link and anchor and writes nothing. Run it first, on the commit you tagged.

### 9. Redraw the roadmap chart

If a milestone changed status, edit `scripts/roadmap/milestones.json` (`done`, `next` or `planned`) and render the chart. It needs ImageMagick 7 and the Cinzel typeface (SIL Open Font License, from Google Fonts):

```sh
python3 scripts/roadmap/render.py --font /path/to/Cinzel.ttf
```

This writes `docs/assets/plates/roadmap.jpg`. Update the status line and the table in [Roadmap](./roadmap.md) and the image description in the README. Commit all of it on a `docs/` branch.

## Publishing to npm (planned)

Publishing to npm is not done. It is part of M7 ([#8](https://github.com/vkmtx/botticelli/issues/8)). Until then, every release page tells people to install from the tarball. The `release` workflow has no publish step.

The first publish has a fixed order. npm can only set up a trusted publisher for a package that already exists, so the first version cannot come from CI. The npm facts here are from the npm docs on [trusted publishing](https://docs.npmjs.com/trusted-publishers/) and [`npm trust`](https://docs.npmjs.com/cli/v11/commands/npm-trust/), checked 2026-12-28.

1. **Get the owner's approval** for the package name and the version. Nothing is published without it.
2. **Publish the first version by hand.** Download the tarball from the GitHub release, [verify it](#6-verify-the-tarball), then publish that file from your own machine with `npm publish botticelli-X.Y.Z.tgz`, signed in with two-factor authentication. This version has no npm provenance.
3. **Have the publishing workflow ready.** It needs `id-token: write`, npm 11.5.1 or later and Node 22.14.0 or later. Writing it is part of M7.
4. **Configure the trusted publisher** in the package settings on npmjs.com: the repository and the workflow file name. Under allowed actions, select `npm publish` if the workflow publishes directly. A new configuration only allows `npm stage publish` by default.
5. **Complete the first publish from CI within 2 days.** A new configuration that has no successful publish in that time expires. Delete it and create it again. npm never accepts the same version twice ([unpublish policy](https://docs.npmjs.com/policies/unpublish/)), so this publish needs a new release.

After that works, npm recommends restricting token access: in the package's publishing access settings, require two-factor authentication and disallow tokens.

## Troubleshooting / FAQ

**The workflow says `Tag … does not match package.json`.** The tag and `version` differ. Fix `package.json` on `dev` and `main`, delete the tag and tag again.

**The workflow says `No CHANGELOG.md section for X.Y.Z`.** The heading is missing, misspelled or empty. It must read `## [X.Y.Z] - date` and hold at least one line.

**Do I tag `dev`?** No. Tag `main`, after the merge.

**Can I release from a branch other than `main`?** No. A release is a tag on `main`.
