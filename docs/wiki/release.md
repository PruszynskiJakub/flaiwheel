# Release

How a maintainer releases flaiwheel (owner ruling R13 in [rebuild-rulings.md](decisions/rebuild-rulings.md); the
`release` policy and the tag from the workflow, [release-policy.md](decisions/release-policy.md)).

## What is released

The npm package `@pruszynskijakub/flaiwheel` on GitHub Packages (`https://npm.pkg.github.com`). It ships the
TypeScript source (`src/`, with the Claude Code plugin in `src/plugin/` and the built-in policies in
`src/policies/builtin/`) and `README.md`; nothing of `test/` or `docs/`. The bin `flaiwheel` is `src/cli.ts` with
a `#!/usr/bin/env bun` shebang, so Bun (`engines.bun`, 1.3 or newer) is required to run it. There is no build step.

`test/unit/package.test.ts` guards the shape: scoped name, registry, bin with a bun shebang, `files` covering the
plugin and the built-in policies, and the release workflow's tag check.

## Procedure: the `release` policy

flaiwheel releases itself. The home's `.flaiwheel/policies/release.yaml` takes an issue to a merged release PR;
the `release` workflow publishes and tags once that PR is on `main`.

1. Open an issue assigned to the owner with the labels `flaiwheel`, `release` and `version`. Three labels, because
   the most labels wins (SPEC §4.2): with two, `release` would tie `hotfix`'s two, a load error.
   The body may name the version (`0.4.0`); otherwise the writer picks it.
2. `notes` (writer): `release.md`, the next version and the changes since the last release, for a user of
   flaiwheel, under `### Breaking`, `### Added`, `### Fixed` (`###`: they sit under the version's `##` heading
   in `CHANGELOG.md`, and the GitHub Release takes the text down to the next `##`).
3. `notes-approved` (owner): `flaiwheel approve <issue> notes-approved`, or `reject` with a note to have them
   rewritten. This is where the version is settled.
4. `bump` (writer): sets `version` in `package.json`, puts the notes at the top of `CHANGELOG.md`, commits
   `Release X.Y.Z`. No tag, no push.
5. `tests` (`bun run test:local`), then `pr`: a draft PR with the notes as its body; CI runs `test:local` and
   `test:e2e` on it. `up-to-date` keeps it merged with `main`; `ready` marks it ready.
6. You merge the PR on GitHub. The `release` workflow sees `package.json` change on `main` with `vX.Y.Z` not yet
   tagged: it runs `test:local` and `test:e2e`, `npm publish`es, pushes the annotated tag `vX.Y.Z`, and creates the
   GitHub Release `vX.Y.Z` with the version's `CHANGELOG.md` section as its text (GitHub's generated notes when
   there is none). The issue closes when the PR is merged; check the package page (the repo's Packages section)
   shows the new version.

Versions are semver, `0.x` while v1 settles: a change that breaks a policy, the CLI or the journal bumps the minor
(`0.3.0` → `0.4.0`); anything else the patch. A push to `main` that changes `package.json` but not its version
(a dependency) publishes nothing: `vX.Y.Z` is already tagged.

## By hand

The workflow also publishes on a pushed `v*` tag that equals `v<package.json version>` (it fails otherwise), and
pushes no tag then; it still creates the GitHub Release. From a clean, green `main`:

```sh
# bump "version" in package.json, add the CHANGELOG.md entry
git commit -am "Release X.Y.Z"
git tag -a vX.Y.Z -m "flaiwheel X.Y.Z"
git push origin vX.Y.Z      # the tag first: it publishes, then the push to main finds vX.Y.Z tagged
git push origin main
```

## When the workflow fails

- Before `npm publish` (a test failed): nothing is published and no tag is pushed. A timing flake in `test:e2e` on
  a loaded runner: re-run the failed job (`gh run rerun <id> --failed`). A real failure: fix it on `main` through a
  PR (its merge doesn't touch `package.json`, so it starts no release), then push the tag `vX.Y.Z` by hand on the
  fixed `main` (above).
- After `npm publish`, at the tag: the version is out but untagged. Tag the merge commit by hand
  (`git tag -a vX.Y.Z <sha> && git push origin vX.Y.Z`); that run fails at `npm publish` (a version can't be
  published twice), which is harmless, so it creates no GitHub Release: create it by hand
  (`gh release create vX.Y.Z --verify-tag --title "flaiwheel X.Y.Z" --notes-file <the CHANGELOG.md section>`).
- At the GitHub Release step: the version is out and tagged; create the release by hand, as above.
- Never move or delete a pushed tag; a version can't be published twice. Go to the next patch instead.

## Checking a package before tagging

```sh
npm pack --dry-run                      # list what the tarball holds
npm pack                                # build pruszynskijakub-flaiwheel-X.Y.Z.tgz
mkdir /tmp/fw && cd /tmp/fw && bun init -y && bun add /path/to/pruszynskijakub-flaiwheel-X.Y.Z.tgz
bunx flaiwheel --help                   # the shipped package runs outside the repo
```

## Installing (users)

`.npmrc` with `@pruszynskijakub:registry=https://npm.pkg.github.com` and
`//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}` (a token with `read:packages`), then
`bun add -g @pruszynskijakub/flaiwheel`. See the README and `.npmrc.example`.

## CI

`.github/workflows/ci.yml` runs `bun run test:local` and `bun run test:e2e` on every push and pull request to
`main`. `.github/workflows/release.yml` runs both again before it publishes.
