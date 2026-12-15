# flaiwheel

flaiwheel carries issues to merged pull requests: it reads the issues of a repo (the home), runs coding agents on the goals
of the matching policy, asks the owner where a policy says so (approve a spec, answer a question), and delivers
the result as a pull request. The exact behaviour is in [docs/SPEC.md](docs/SPEC.md); the words are defined in
[GLOSSARY.md](GLOSSARY.md); how to write or change a policy, every keyword and `$` word with examples, is
[docs/POLICIES.md](docs/POLICIES.md).

## Install

flaiwheel ships as TypeScript source and runs on [Bun](https://bun.sh) (1.3 or newer). Install Bun first.

The package lives on GitHub Packages, which needs a token even for reading:

1. Create a GitHub personal access token (classic) with the `read:packages` scope and export it as `GITHUB_TOKEN`.
2. Put this in `~/.npmrc` (see [.npmrc.example](.npmrc.example)):

   ```
   @pruszynskijakub:registry=https://npm.pkg.github.com
   //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
   ```

3. Install the CLI:

   ```sh
   bun add -g @pruszynskijakub/flaiwheel
   flaiwheel --help
   ```

The agents run through Claude Code (`claude` on `PATH`, or the binary named by `FLAIWHEEL_CLAUDE`).

## Quick start: a local home

Issues are JSON files in the home and pull requests live in flaiwheel's state; good for trying flaiwheel out.

```sh
cd my-repo
flaiwheel init          # writes .flaiwheel/repo.yaml and .flaiwheel/policies/
# name your test command in repo.yaml (the built-in story and hotfix need it):
#   checks:
#     tests: bun test
flaiwheel policy check  # every policy loads
# open an issue: issues/1.json, with assignee the owner from repo.yaml
#   { "title": "Add a --verbose flag", "labels": ["flaiwheel"], "assignee": "<owner>" }
flaiwheel tick          # one pass: observe issues, run what is ready
flaiwheel watch         # tick again and again
flaiwheel status        # what every issue is doing and what waits on you
flaiwheel approve issue-1 spec-approved   # answer what waits on you (`reject … --note` to send it back)
flaiwheel world merge 1 # the local forge has no web page: merge PR 1 here
```

## Quick start: a GitHub home

Issues and pull requests live on GitHub. flaiwheel talks to GitHub through the [`gh`](https://cli.github.com) CLI with
your own login (`gh auth login`); it handles no tokens itself. `FLAIWHEEL_GH` names another `gh` binary.

```sh
cd my-repo              # a clone whose remote `origin` is on GitHub
flaiwheel init --github owner/name
flaiwheel watch
```

- `owner` in `.flaiwheel/repo.yaml` is your GitHub login.
- flaiwheel only sees open issues assigned to you. An issue assigned to you with the label `flaiwheel` starts a
  story; an unlabelled one is triaged once. Issues nobody assigned to you are never touched.
- Review comments on the pull request are unresolved review threads: flaiwheel reworks them, and you press
  Resolve on GitHub. Conversation comments are ignored.
- flaiwheel never merges: merging the pull request is yours, on GitHub. The `flaiwheel world …` commands are for
  the local forge only.

## Release

flaiwheel releases itself through the home's `release` policy: open an issue assigned to the owner with the labels
`flaiwheel`, `release` and `version`, approve the release notes and version it drafts, and merge its PR. The merge
changes `package.json`'s version on `main`; the `release` workflow (`.github/workflows/release.yml`) then runs
`test:local` and `test:e2e`, publishes to GitHub Packages, pushes the tag `vX.Y.Z` and creates its GitHub Release. Each release is in
[CHANGELOG.md](CHANGELOG.md). Details, and releasing by hand: [docs/wiki/release.md](docs/wiki/release.md).

## Development

```sh
bun install
bun run test:local      # unit, integration, typecheck (before every commit)
bun run test:e2e        # e2e and goldens (before a merge to main)
```

See [AGENTS.md](AGENTS.md) for the rules of this repo.
