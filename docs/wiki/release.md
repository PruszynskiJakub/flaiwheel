# Release

How a maintainer releases flaiwheel (owner ruling R13 in [rebuild-rulings.md](decisions/rebuild-rulings.md)).

## What is released

The npm package `@pruszynskijakub/flaiwheel` on GitHub Packages (`https://npm.pkg.github.com`). It ships the
TypeScript source (`src/`, with the Claude Code plugin in `src/plugin/` and the built-in policies in
`src/policies/builtin/`) and `README.md`; nothing of `test/` or `docs/`. The bin `flaiwheel` is `src/cli.ts` with
a `#!/usr/bin/env bun` shebang, so Bun (`engines.bun`, 1.3 or newer) is required to run it. There is no build step.

`test/unit/package.test.ts` guards the shape: scoped name, registry, bin with a bun shebang, `files` covering the
plugin and the built-in policies, and the release workflow's tag check.

## Procedure

1. On `main`, with `bun run test:local` and `bun run test:e2e` green.
2. Bump `version` in `package.json` (semver; `0.x` while v1 settles) and commit: `git commit -am "Release X.Y.Z"`.
3. Tag the commit: `git tag vX.Y.Z` (exactly `v` + the package.json version).
4. Push both: `git push origin main vX.Y.Z`.
5. Watch the `release` workflow (`gh run watch`). It:
   - checks the tag equals `v<package.json version>` and fails otherwise;
   - runs `bun install --frozen-lockfile` and `bun run test:local` (unit, integration, typecheck);
   - runs `npm publish` with the job's `GITHUB_TOKEN` (`packages: write`).
6. Check the package page on GitHub (the repo's Packages section) shows the new version.

A version can't be published twice. If the workflow fails after the tag is pushed, fix on `main`, bump to the next
patch version and tag again; don't move a pushed tag.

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

`.github/workflows/ci.yml` runs `bun run test:local` on every push and pull request to `main`. The e2e tier and the
goldens stay local (several minutes, and they need no GitHub).
