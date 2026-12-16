# flaiwheel

flaiwheel carries issues to merged pull requests: it reads the issues of a repo (the home), runs coding agents on the goals
of the matching policy, asks the owner where a policy says so (approve a spec, answer a question), and delivers
the result as a pull request. The exact behaviour is in its tests and [scenarios](test/golden/scenarios/), the reasons
in [docs/wiki/](docs/wiki/index.md); the words are defined in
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
#   { "title": "Add a --verbose flag", "labels": ["flaiwheel", "policy:story"], "assignee": "<owner>" }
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
- flaiwheel only sees open issues labelled `flaiwheel`. One assigned to you with one policy label,
  `policy:<name>` (`policy:story`, `policy:hotfix`, `policy:triage` or a home policy), runs that policy. Issues
  without the `flaiwheel` label are never touched.
- Review comments on the pull request are unresolved review threads: flaiwheel reworks them, and you press
  Resolve on GitHub. Conversation comments are ignored.
- flaiwheel never merges: merging the pull request is yours, on GitHub. The `flaiwheel world …` commands are for
  the local forge only.

## repo.yaml

Everything flaiwheel reads from the home is in `.flaiwheel/`: `repo.yaml`, and the home's own policies in
`policies/*.yaml` (optional; the built-ins `story`, `hotfix` and `triage` are always there).

```yaml
owner: you                                # with GitHub: your login
base: main
remote: origin                            # the plain git remote, also on GitHub
tracker: { kind: local, dir: issues }     # or { kind: github, repo: owner/name }
forge: { kind: local }                    # or { kind: github, repo: owner/name }
setup: bun install --frozen-lockfile      # optional
checks:
  tests: bun test
executors:
  opus:    { harness: claude, model: opus }
  sonnet:  { harness: claude, model: sonnet }
  default: sonnet
  coder:   [opus, sonnet]
```

- **Executors.** A goal's `by:` names one. An entry is a definition `{ harness, model? }`, another executor's name,
  or a list tried in order: the first whose harness is available runs (a run never switches mid-run). A name the
  home doesn't define falls back to `default`. The built-ins name `coder`, `reviewer` and `writer`.
- **Setup** runs with `sh -c` at the root of every tree flaiwheel hands over: before each check and before each
  run. It fails on a nonzero exit, after 10 minutes, or when it leaves a tracked or unignored file changed
  (`node_modules/` is fine). A failure before a check fails the check; before a run, the run starts anyway and its
  brief says so.
- **Runs use your own setup**: your environment, MCP servers, plugins and Claude Code settings, as is. flaiwheel adds
  its skills plugin, its hooks, and denies the outward commands (`git push`, `gh`, `curl`, …): it makes every outward
  effect itself.
- **After an issue ends** flaiwheel never closes, unassigns or relabels it; a merged PR's `Closes #<n>.` closes it
  (on GitHub only when the PR's base is the default branch). A closed issue never starts again: open a new one.
- The state (journals, worktrees, runs) lives outside the home, in `FLAIWHEEL_STATE` (default
  `~/.local/state/flaiwheel/<home>-<hash>/`).

## Release

flaiwheel releases itself through the home's `release` policy: open an issue assigned to the owner and labelled
`flaiwheel` and `policy:release`, approve the release notes and version it drafts, and merge its PR. The merge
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
