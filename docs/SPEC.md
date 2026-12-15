# flaiwheel v1: specification

Status: draft, 2026-12-07; goal syntax of 2026-12-13 ([goal-syntax.md](wiki/decisions/goal-syntax.md)); CI of 2026-12-14 ([ci-wait.md](wiki/decisions/ci-wait.md)). Ahead of the code: see NOTES.md, Code behind SPEC.

flaiwheel takes an issue through a policy: a graph of goals, each of which must become true. An AI goal is done by a run under the executor the goal names, in the issue's worktree when it commits and in a throwaway copy when it doesn't, and hands back delivered files; flaiwheel does the rest. Everything that happens is written to the issue's journal, kept in the state, outside the home. [GLOSSARY.md](../GLOSSARY.md) defines these words (§2).

This is the contract v1 is built against. When code and this file disagree, this file wins. The rulings and their reasons are in [decisions/](wiki/decisions/). This file says only what to build. If something here is ambiguous, pick the simplest reading, write it down in `NOTES.md`, and carry on. The readings this spec took are listed at the end.

The expected behaviour, scenario by scenario, is in [GOLDENS.md](GOLDENS.md).

## 1. What v1 is

flaiwheel moves a piece of work from a tracker issue to a merged pull request. Agents do the work in their own harness. flaiwheel decides which agent runs next and why, and it makes every outward effect itself, under a receipt.

**In v1:**
- the goal grammar: one verb per goal (`make:` with `by:`, `run:`, `act:`, `wait-for:`, `ask:`), `requires:`, `redo-when:` and each verb's rule, `if-fails:`, goal states, graph order, pinning; a home policy that replaces a built-in whole, started from `flaiwheel policy copy`;
- built-in policies: `story`, `hotfix`, `triage`, each one complete file;
- executors, named per home in `repo.yaml`, each a harness and model or an ordered list of other executors (fallback); built-in policies name `coder`, `reviewer` and `writer`;
- what an AI goal makes: `$code` (in the issue's worktree), `$findings` (a verdict) and file names (any files); every run whose goal doesn't make `$code` works in a throwaway copy;
- skills: the method an agent follows, named by a goal as a hint and loaded by the harness; flaiwheel ships its own as a plugin (§10.5);
- harnesses: `scripted` (deterministic, for tests) and `claude`;
- a home: the repo `flaiwheel init` ran in; state outside every repo;
- AI steps run as the user: the user's environment and harness configuration as is, plus flaiwheel's plugin, hooks and denies (§10.3);
- a local tracker, a local forge and a local git remote, so everything runs offline;
- a GitHub tracker and a GitHub forge, through the `gh` CLI as the user's own login (§3, §8.2), so flaiwheel can carry its own issues; the remote stays the plain git remote;
- a release as the npm package `@pruszynskijakub/flaiwheel` on GitHub Packages (§14);
- `init`, `policy explain`, `policy check`, `policy match`, `policy migrate`, `policy copy`.

**Not in v1:** fan-out (epics and slices); goals or policies that apply only under a condition (`if:`); policies built from other policies (`extends`, `without`); always-on policies (learning, simplification); additions that apply to every policy at once; notes a run leaves for the next run of its goal; news of the journal on agent replies; folder entries in `make:` (a number of files not known in advance); issues that read or change repos other than the home (with an automatic forbid list and private repos); `rerun` and `waive`; executor `presence`, `background` and `notify`; named approvers; triage as a conversation (answering again on new issue comments); GitLab adapters; flaiwheel merging a PR on GitHub, or reading its conversation comments; the calls left open in [goal-policies.md](wiki/decisions/goal-policies.md) (D, I, N, P). Code must not decide these by accident.

**Open:** the disk cost of a copy per run (measure on a live run).

## 2. Words

Every word flaiwheel uses is defined once, in [GLOSSARY.md](../GLOSSARY.md). One name per thing: code, CLI, journal and docs use those and no others.

## 3. Files in the home

Everything flaiwheel reads from the home lives in `.flaiwheel/`:

```
.flaiwheel/
  repo.yaml          owner, base, remote, tracker, forge, setup, checks, executors
  policies/*.yaml    the home's own policies (optional; built-ins are always there, §4.2)
```

```yaml
# .flaiwheel/repo.yaml
owner: you
base: main
remote: origin
tracker: { kind: local, dir: issues }
forge: { kind: local }
setup: bun install --frozen-lockfile
checks:
  tests: bun test
executors:
  opus:    { harness: claude, model: opus }
  sonnet:  { harness: claude, model: sonnet }
  default: sonnet
  coder:   [opus, sonnet]
```

**Executors.** Each entry under `executors:` is a definition `{ harness, model? }`, or the name of another executor, or an ordered list of names. `by: <name>` resolves to the entry of that name; a name the home doesn't define falls back to `default`. A list is a fallback: at launch the first entry whose harness is available runs; a run never switches executor mid-run. `run.started` records which one ran: `executor` is the goal's `by:` name as written, and `harness` and `model` are the definition's that ran, after aliases, `default` and fallback (a `coder: [opus, sonnet]` run that fell back records `coder`, `claude`, `sonnet`; a `reviewer` the home doesn't define records `reviewer` and `default`'s harness and model). Briefs, `status` and `history.md` print that name. Executors are set only here, reviewed with the home: there is no per-machine override. Choosing executors is the owner's job; flaiwheel doesn't compare model families.

**Setup.** `setup:` is one optional command (a string; anything else is a load refusal), not a list and not per check. flaiwheel runs it with `sh -c` from the tree's root in every tree it hands over, every time: before each check, in the check's fresh checkout (§9), and before each run, in its copy or in the issue's worktree (§10.1, §12 step 4), so agents start with dependencies ready and a check's command and log are only about the check. It has its own time limit, 10 minutes (a timeout is a failure: `setup timed out after 600000 ms`), and runs with the env of the check or run it serves. A setup fails on a nonzero exit, on its time limit, or when it leaves the tree changed: the runtime compares `git status --porcelain` before and after, and any path setup changed (a modified tracked file, an untracked file not ignored) fails it, `setup left <n> changed paths: <first few>`; ignored files (`node_modules/`) are fine, and nothing is reverted. Without `setup:` nothing changes. `flaiwheel init` writes none.

**Tracker and forge.** `kind: local` keeps issues in the home (`tracker.dir`, one JSON file each) and PRs in the state (§13). `kind: github` names a GitHub repository as `repo: <owner>/<name>`, required (no default from the remote's URL); the tracker and the forge may each be either kind:

```yaml
# .flaiwheel/repo.yaml of a home on GitHub
owner: octocat                                   # the owner's GitHub login
remote: origin                                   # the plain git remote, as on any home
tracker: { kind: github, repo: octo-org/home }
forge:   { kind: github, repo: octo-org/home }
```

flaiwheel talks to GitHub only through the `gh` CLI, with the user's own login: it handles no token. `FLAIWHEEL_GH` names the binary (default `gh` on PATH), as `FLAIWHEEL_CLAUDE` names claude's. A failed `gh` call fails what called it with gh's message (an action's `action.finished { ok: false }`, a tick's note), like a failed git call.

The github tracker sees only **open issues assigned to the owner** (with a github tracker, `owner` is the owner's GitHub login); pull requests are not issues. An issue nobody assigned to the owner is never observed, so no policy, `triage` included, ever touches it. Issue `issue-<n>` is GitHub issue `#<n>`; its labels are the label names, its assignee the owner's login when the owner is among its assignees, its comments each with the commenter's login.

**After an issue ends.** flaiwheel never closes, unassigns or relabels an issue on the tracker: not after `triage`, nor after any other end that is not a merged PR (`abandoned`, `withdrawn`). An issue it answered stays open and assigned for a person to close. A merged PR's `Closes #<n>.` (§8) closes the issue, but that is the forge's doing, and on GitHub it happens only when the PR's base is the repository's default branch (an accepted limit: with another `base`, the issue stays open). An issue whose journal is closed never starts again, whatever its labels or assignee become: relabelling a triaged issue does nothing; to ask again, open a new issue.

There is no setting for MCP servers, plugins or the harness's own settings: every run uses the user's, as is (§10.3).

What a run may touch never follows from its executor: it follows from what its goal makes (§10.1).

## 4. Policies

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). What a policy may say and what the loader refuses is pinned by `test/unit/loader.test.ts`, `test/unit/schema-files.test.ts` and `test/unit/executors.test.ts`; `policy explain` by `test/unit/explain.test.ts`; `policy copy` and `policy check`'s drift warning by `test/integration/policy-copy.test.ts` and `test/e2e/policy-copy.test.ts`; `policy migrate` by `test/unit/migrate.test.ts`. The built-ins are `src/policies/builtin/`. Why: [goal-syntax.md](wiki/decisions/goal-syntax.md), [pr-body.md](wiki/decisions/pr-body.md), [ci-wait.md](wiki/decisions/ci-wait.md). How to write one: [POLICIES.md](POLICIES.md).

## 5. Vocabulary and versions

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). The vocabulary entries and their declarations are pinned by `test/unit/vocab.test.ts`; what an AI goal makes, `end ok`'s checks and the hash over several files by `test/unit/delivered.test.ts`; each goal's version and what each `redo-when:` target records by `test/unit/kernel-receipts.test.ts`; each verb's `redo-when:` rule by `test/unit/loader.test.ts`; the diff id by `test/integration/git-diff-id.test.ts`. Why: [goal-syntax.md](wiki/decisions/goal-syntax.md) S5, S6.

## 6. Journal

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). Appending, the lock, the head check and reading a corrupt journal are pinned by `test/integration/journal.test.ts`; every entry kind, its author, its data and the envelope by `test/unit/schema-entries.test.ts`; what counts as evidence for each kind of goal by `test/unit/kernel-step.test.ts`. The kinds are `src/schema/entries.ts`.

## 7. Deciding what happens next

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). Goal states, failure and rework, one step, withdrawn, fixed behaviour, findings and the undo are pinned by `test/unit/kernel-step.test.ts` (one `describe` per part), the lifecycles by `test/unit/kernel-phases.test.ts` and `test/unit/kernel-explicit-states.test.ts`, the GOLDENS' journals entry by entry by `test/unit/kernel-goldens.test.ts`, and back to draft through the CLI by `test/e2e/unready.test.ts`. Why: [goal-syntax.md](wiki/decisions/goal-syntax.md) S9, [goal-policies.md](wiki/decisions/goal-policies.md), [rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R1, R5, R8, R18, R20.

## 8. Actions

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). Each action's effect, replay, key and receipt over real git is pinned by `test/integration/actions.test.ts` and `test/integration/comment-action.test.ts`; the forbidden words by `test/unit/forbid.test.ts`; GitHub (the `gh` calls, the marker, review threads as PR comments, batched reads, CI from `statusCheckRollup` and its failed log) by `test/integration/forge-github.test.ts`, `test/integration/tracker-github.test.ts`, `test/integration/gh.test.ts` and `test/e2e/github-home.test.ts`, over the fake gh; the local tracker, forge and remote by `test/integration/adapters.test.ts`; what each wait reads by `test/integration/world-reads.test.ts`. What is assumed of the real GitHub and not yet confirmed live: NOTES.md. Why: [rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R8–R12, R14, R15, [ci-wait.md](wiki/decisions/ci-wait.md), [pr-body.md](wiki/decisions/pr-body.md), [goal-policies.md](wiki/decisions/goal-policies.md) W.

## 9. Checks

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). Pinned by `test/integration/checks.test.ts` (the fresh checkout, the time limit, the log cap, its TMPDIR, setup before the command) and `test/integration/agent-check.test.ts` (an agent's check, once per command). Why: [setup.md](wiki/decisions/setup.md).

## 10. Runs

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). Where a run works (the worktree, a sealed copy) and setup before it are pinned by `test/integration/workspace.test.ts` and `test/e2e/setup.test.ts`; delivered files, `$FLAIWHEEL_OUT` and `end ok`'s refusals by `test/unit/delivered.test.ts`, `test/integration/end-ok.test.ts` and `test/e2e/agent.test.ts`; the brief (sections, reading order, Rework, size, the 8 KB refusal, the live example of run 5 byte for byte) by `test/unit/brief.test.ts`; which input files a run gets and what they hold by `test/unit/inputs.test.ts`; a brief and input folder per built-in goal by `test/e2e/brief.test.ts` (snapshots in `test/e2e/briefs/`). The claude harness's command line, tool policy and env by `test/unit/harness-claude.test.ts` and `test/unit/tool-policy.test.ts`, end to end over a fake claude by `test/e2e/claude-harness.test.ts`; executor fallback by `test/unit/executors.test.ts` and `test/unit/harness-registry.test.ts`; the scripted harness by every golden (`test/golden/README.md`); authority by `test/unit/authority.test.ts` and GOLDENS 7; the plugin and its skills by `test/unit/plugin.test.ts`; the hooks by `test/unit/run-hooks.test.ts`. Why: [runs-skills-briefs.md](wiki/decisions/runs-skills-briefs.md) (R2 authority is best-effort, D8 the brief by reference, D9–D10 the tool policy and skills, U1 runs as the user; open: deny rules under `--dangerously-skip-permissions`), [goals-and-executors.md](wiki/decisions/goals-and-executors.md), [setup.md](wiki/decisions/setup.md).

## 11. CLI

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). The commands, their flags and exit codes are `flaiwheel --help` (`src/cli.ts`). Owner commands through the CLI are pinned by `test/e2e/tick.test.ts`, `test/e2e/tick-rules.test.ts` and `test/e2e/agent.test.ts` (`watch`, `--json`, `policy`); `init` by `test/integration/init.test.ts`; `status` by `test/unit/summary.test.ts` and `test/integration/status-notes.test.ts`; `why` by `test/unit/why.test.ts`; `policy explain` by `test/unit/explain.test.ts`; agent commands and their refusals by `test/e2e/agent.test.ts` and GOLDENS 7; the world commands, refused on GitHub, by `test/integration/gh.test.ts`.

## 12. Runtime: one tick

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). The phases (observe, reconcile, settle, launch, cleanup, waiting list) are `tick()` in `src/runtime/tick.ts`. Pinned by `test/e2e/tick.test.ts` and `test/e2e/tick-rules.test.ts` (what a tick prints, `nothing to do`, launch and `cannot launch`, the issue lock), `test/integration/world-reads.test.ts` (observe), `test/e2e/claude-harness.test.ts` (reconcile: a crash, the time limit, a detached run's entries printed once), `test/e2e/cleanup.test.ts` (close, withdrawn), `test/unit/waiting.test.ts` (`waiting.md`), and the goldens end to end. Why: [rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R16–R19.

## 13. State

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). The state folder's layout is `statePaths` in `src/util/fs.ts`, pinned by `test/unit/util.test.ts`; cleanup on close by `test/integration/cleanup.test.ts` and `test/e2e/cleanup.test.ts`. Why: [rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R17.

## 14. Code

Bun ≥ 1.3, TypeScript strict, ESM. Dependency: `zod`. YAML through Bun's built-in parser.

```
src/
  cli.ts
  schema/     zod: envelope, entry kinds, repo.yaml, policy files
  journal/    append, lock, read, validate
  loader/     files → flat graph; home policies; redo-when rules; executors; explain
  kernel/     states, step, fixed behaviour (§7)              (pure)
  vocab/      starts, actions, waits, delivered files (one file each)
  runtime/    tick, observe, reconcile, settle, launch, workspaces, brief, waiting
  adapters/   tracker-local, forge-local, tracker-github, forge-github, gh (the gh CLI), harness-scripted, harness-claude
  util/       git, fs, hash
  plugin/     flaiwheel's Claude Code plugin: .claude-plugin/plugin.json, skills/<name>/; data, not code
```

- `kernel/` and `loader/` are pure, and so are the pure halves of `vocab/` modules (schemas, delivered-file checks, `redo-when:` rules, version rules). A test scans imports to prove it.
- A new vocabulary entry is a new file in `vocab/` and a line in its registry. If it needs a change in `kernel/`, the change is a grammar change and needs an ADR.
- A tracker or forge kind is a file in `adapters/` and a line in its registry; repo.yaml accepts exactly the registry's kinds.

**Release.** The npm package `@pruszynskijakub/flaiwheel` on GitHub Packages (`npm.pkg.github.com`) ships the TypeScript source with the bin `flaiwheel` (`src/cli.ts`, `#!/usr/bin/env bun`): Bun is required to run it, and there is no build step. A GitHub Actions workflow publishes it, after typecheck and the unit, integration and e2e tests pass: on a push to the base that changes `package.json` to a version not yet tagged, then tagging it `v<version>`; or on a pushed `v*` tag that equals `v<version>`. The home's `release` policy drafts the version and notes and opens the PR whose merge does the first ([release.md](wiki/release.md)).

## 15. Tests

- **Unit:** loader (a home policy replacing a built-in, every refusal, unknown keys in flaiwheel's words, each verb's `redo-when:` rule and default, the structure rules, graph order, precedence, executor resolution and fallback lists); `story` and `hotfix` sharing every goal but `spec`, `spec-approved` and `code` word for word; `policy explain`'s columns; §7 as tables (journal → states → moves) for every rule, the undo among them; delivered files (each shape, each refusal, the entries and evidence each makes, the hash over several files); schemas; authority; brief (sections, the reading order, the Outputs section, determinism, every scenario's brief ≤ 4096 bytes with a 70-character state path, the refusal past 8 KB, Rules and How to end always present, ids cut to 12 characters, each skill as exactly one hint line, `flaiwheel:` only for the plugin's skills, with no `SKILL.md` path, description, excerpt or `Done when` echo); input files (which are written for which run, their content from the journal, a review's `rework.md` naming the PR comment that caused the rework, the check log tail cap); snapshots of a brief and input folder for each built-in goal; the plugin (`plugin.json` named `flaiwheel`, every skill under 3 KB, no `flaiwheel` command in any); the tool policy (the claude harness's flags, the outward commands' denies on every run, path rules as `//<real path>/**`, no `--strict-mcp-config`, `--plugin-dir` on every run, the env as the user's without the home); claude command construction and its hook settings (the Stop hook's two blocks, the reminder, no `PreToolUse` hook); purity of imports.
- **Setup:** the loader (a string, absent, a non-string refused); the brief's line and `repo.md` (unit); setup in a worktree (again on an existing one), a copy and a check's checkout, passing, failing, timing out and leaving changes, with a worktree already dirty before it (integration); a tick whose setup fails, its check failing unrun and the rework it sends (e2e).
- **Integration:** journal locking under two writers; each action over real git with a bare remote, and its replay; `mark-ready`'s undo and its replay, and taking it on a PR already ready (no forge write); the forbid scan; diff ids across clean and conflicting base merges; a copy has no remote, alternates, hooks or ref of the owner's, and only its declared files come back; `end ok` refusing a missing or invalid delivered file; local tracker and forge; the github tracker and forge, and `gh` itself, over a fake `gh` that serves canned JSON and records its calls (a test never calls the real GitHub API).
- **E2E:** `policy copy` (the header, `--as`, both refusals) and `policy check`'s warning and diff once the built-in's hash differs.
- **Golden:** black-box scenarios through the CLI only, as subprocesses. [GOLDENS.md](GOLDENS.md) lists them with the expected output on paper. A golden file is accepted only after a person has read it. The runtime reads its clock from `FLAIWHEEL_NOW` (an ISO time) when set, so the runner can move time forward for wait limits. Normalisation: drop `at`; trees become `T1, T2, …`, diffs `D1, …`, text hashes `H1, …`, commits `C1, …`, in order of first appearance in the printed output (an id never printed gets no number); temp paths become `<tmp>`.

## Readings taken

Where the sources left a detail open, this spec took the simplest reading. Each needs the owner's check. GOLDENS.md ends with the printed-format and test readings it took; the two lists don't repeat each other.

- **`tracker`, `forge` and `remote` are §2 words**: SPEC and the code used them throughout before §2 named them.
- **`status`'s header shows `rework N of M` once the issue has gone round** (GOLDENS 5, 14, 19), and not before (GOLDENS 1), so a crash retry or a rejection visibly didn't count.
- **A failed CI run with no log read** is `(details in rework.md)` in the Rework line, and its `rework.md` section says why there is no tail (GOLDENS 19); ruling C6 covered only the run with a log.
- **§13 lists every file the state holds**, the claude harness's and the tick lock included.

- **`run.started.executor` is the `by:` name as written**, with the harness and model of the definition that ran (after aliases, `default` and fallback), so briefs, `status` and `history.md` print the name the policy uses (§3).
- **Printed formats from GOLDENS** are taken into this spec: the run summaries (§12), the `end ok` reply (§11), the refusal of a missing or invalid delivered file (§10.1), the authority refusals (§10.4), the scripted harness's lines and its `$FLAIWHEEL_OUT/` paths (§10.3), and `history.md`'s `<how it ended>` (§10.2).
- **The scripted harness's "none left" stays `end ok` with nothing done**; a test scripts every run of a goal that delivers files instead of the harness inventing a file.
- **`default` is needed only when used.** A `by:` name that is undefined, with no `default`, is refused at load. A home that defines every name it uses needs no `default`.
- **Findings shape.** `findings.json` is `{ raised: [{ title, blocking }], resolved: [fid] }`; flaiwheel numbers new findings `F<n>` and stamps the run's diff (from `run.started.versions`), so the agent never writes a diff id.
- **Finding entries are written by `end ok`** with author `agent:<run>`, before `run.ended`; `run.ended.files` carries each delivered file's sha256, so §7 needs no fill step and reads the hash from the journal.
- **`run.planned.goal` is the goal the run works on**, with `from` naming the goal whose failure sent it (a rejected `spec-approved` plans a run of `spec` from `spec-approved`).
- **Skill hint prefix.** A name that is one of the plugin's skills is hinted `flaiwheel:<name>`; any other name bare.
- **A copy is a fresh `git init`** fetching the head (and base) commit by sha, no alternates, not a `git clone --shared` (whose alternates point back into the home's `.git`); it holds the head's history only.
- **File-tool denials by path** on the home, the state's `journals/`, `forge/`, `worktrees/` (copy runs) and the run's `bin/` and `pid`, since deny rules can't carve `out/` out of a denied state folder.
- **`flaiwheel init`** writes no spec folder: specs live in run outputs.
- **`issue.md` carries the issue's comments** for every run, so triage's `answer` reads them with no input file of its own.
- **The `comment` action's replay finds a comment on the issue with the text it would post**; its version is its receipt, and it is recorded at `answer`'s hash (its `redo-when:`), as `open-pr` is at `description`'s.
- **A home policy is a whole policy**: to add a skill to `review`, a home copies `story` and edits `review`'s line (§4.4, §10.5).
- **Owner ruling of 2026-12-09** ([rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R20), taken into §2 and §7.4: a ready PR goes back to draft whenever a goal `ready` requires, directly or through others, does not hold (due, stale included; producing; blocked; or failed) or is being reworked, base moves included; the undo goes alone before the catch-up, and `ready` is taken again once all holds. `ready-approved` is asked again only if the diff changed. GOLDENS 18 `story-base-moves-after-ready`. It supersedes R14's no-flip.
- **Owner rulings of 2026-12-08, after comparing with norn** ([rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R14–R17), taken into §2, §3, §7.1, §7.4, §8, §8.2, §10.2, §12 and §13: R14's undo only on failure (superseded by R20, above); `mark-ready` on a PR already ready is ok with no forge write; flaiwheel never closes, unassigns or relabels an issue, and a closed journal never starts again; a PR comment carries its thread's position and replies (R15); a merged issue's worktree and story branch are removed once no run is there, kept with a note printed once otherwise (R17). Readings taken with them: a world wait closes when a goal it stands on has newer evidence, so `merged` waits anew, its clock from then, while an owner's wait stays pinned to its versions (GOLDENS 11: `ready-approved` is not asked again after a clean base move). R17's "reason `merged`" is read as a close by a done goal that waits for `pr-merged` (`merged` in the built-ins; a custom policy's merged goal counts whatever its name); cleanup also keeps a branch checked out in another worktree, since git can't delete it; it reads the remote-tracking ref as last fetched and does no fetch of its own.
- **Owner rulings of 2026-12-07 on GitHub and the release** ([rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R10–R13), taken into §1, §3, §8.2, §11, §12, §13, §14 and §15: a GitHub tracker and forge through `gh`; the tracker sees open issues assigned to the owner; a PR comment is an unresolved review thread; merging stays GitHub's and `world` is local only; the release on GitHub Packages. Readings taken with them: `repo` is required (no default from the remote's URL: one rule, no URL parsing); a comment id is opaque and forge-made; the action keys and the issue live in a marker in the PR body, so the github forge keeps nothing in the state.
- **Owner rulings of 2026-12-07, after the live run** ([rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R8, R9), taken into §2, §5, §6, §7.1, §7.4 and §8: an action may declare an undo, and `mark-ready`'s returns the PR to draft once `ready` stops holding; `update-branch` fails over local commits the remote lacks.
- **Owner rulings of 2026-12-07** ([rebuild-rulings.md](wiki/decisions/rebuild-rulings.md)), taken into §6, §5, §7.3, §10.3 and §11: an `answered` answers the newest open question; several files' combined hash is the runtime's; a done goal closes on its own evidence; the scripted harness counts runs over the whole state; `init` writes `executors: { default: { harness: claude } }` and no `.gitignore` line.
- **Owner ruling R19 of 2026-12-08** ([setup.md](wiki/decisions/setup.md)), taken into §2, §3, §6, §9, §10.1, §10.2, §12, §13 and §15: a home's `setup:` runs in every tree flaiwheel prepares, before each check and each run; a failure before a run is recorded and said, never `cannot launch`; a failure before a check fails it unrun. Readings taken with it: `run.started.setup` carries a `reason` beside `{ ok, log }` (`exit <n>`, `timed out after <ms> ms`, `left <n> changed paths`), so the brief's line, `Setup failed (<reason>): …`, stays a function of the journal for a failure with no exit code; the brief names the log by its full path, as it does every other file; the left-changes check compares `git status` lines, so a path already dirty before setup that setup changes again is not caught.
- **Owner ruling R18 of 2026-12-08** ([rebuild-rulings.md](wiki/decisions/rebuild-rulings.md), after live run 8), taken into §2, §3, §6, §7.3, §12 and §13: a known open issue that leaves the tracker's list closes `withdrawn`; a live run of it stops; its PR and branch are left alone (kept with cleanup's note); back on the list, it never starts again. Readings taken with it: the observe phase records the fact (`observed issue { listed: false }`) and the kernel closes on it, as on every other observed value, after a done goal (a merge closes its issue on GitHub too); only a whole list withdraws (a `gh` failure, a list at its limit or an entry with no number withdraw nothing), a malformed issue is on the list, and a missing local issues folder is no whole list; the stop is any close's, not only a withdrawal's (`run.stopped { reason: closed }`, then the kill), so a merge while a rework run is live stops it too.
- **Owner ruling of 2026-12-14 on CI** ([ci-wait.md](wiki/decisions/ci-wait.md) C1–C8), taken into §2, §4.1, §5, §8.2, §10.2 and §11: a wait `$pr-ci-passed` on the CI runs at the PR's head commit, polled, never fed by webhook; no runs is pending; every run counts; a failed run is a rework cause with its failed log's tail; not in the built-ins, a home adds it by `policy copy`; `world ci` on the local forge.
- **Owner ruling of 2026-12-13 on the goal syntax** ([goal-syntax.md](wiki/decisions/goal-syntax.md)), taken into §1, §2, §4, §5, §6, §7, §8, §9, §10, §11, §12, §13, §14 and §15: one verb per goal (`make:` with `by:`, `run:`, `act:`, `wait-for:`, `ask:`); `requires:` the only order and `redo-when:` only when a goal stops counting, checked against each verb's rule; `if-fails:`, `description:`; no `if:` (no off state, no `skipped`), no `extends` or `without`; built-ins flat, changed by `policy copy` with a drift warning in `policy check`; the words AI goal, check, action, wait, approval; `action.requested`/`action.finished`; `flaiwheel question`. No migration: flaiwheel reads only this grammar and knows no other (S13). Readings taken with it:
  - `starts` is required, since there are no bases.
  - Evidence `versions` are keyed by the `redo-when:` target as written (`$change`, `$files`, `$main`, `$branch`, a goal's name). The stale reason in `run.planned` names `code` for `$change` and `$files` (`due, stale (code changed: D1 → D2)`), `base` for `$main`, `branch` for `$branch`, and a goal by its name.
  - A file goal is an AI goal whose `make:` is file names only. `open-pr`'s body and `comment`'s text are the first file of the file goal named in their `redo-when:`.
  - A rejected approval with several `redo-when:` targets reworks the goal behind the first as written.
  - The copy's header holds the sha256 of the built-in file's bytes as shipped; the drift diff compares the current built-in (renamed as the copy) with the copy without its header, so the header is never a difference.
  - What `step` returns are **moves** (`take_action`), since **action** names a kind of goal; the commands denied to runs are **the outward commands**.
  - A blocked goal's status line and `why` say `requires`; `description:` is shown by `policy explain` (the row under the goal) and `status <issue>` (the row under the goal, indented to the state column), never in a brief.
  - The branch's observed value drops `paths` and `size`, and an issue's observed value is its labels and assignee: they fed only `if:`.
