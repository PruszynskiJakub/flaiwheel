# flaiwheel v1: specification (retired)

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)): the words are in [GLOSSARY.md](../GLOSSARY.md), the reasons in [decisions/](wiki/decisions/), the behaviour in the tests and in [GOLDENS.md](GOLDENS.md)'s scenarios, and the orientation in [AGENTS.md](../AGENTS.md). Each heading below stays only so that the "SPEC §N" comments in `src/` and `test/` lead somewhere, until one pass removes them; it names the tests that pin what the section said.

## 1. What v1 is

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). What flaiwheel is: [README.md](../README.md). What is left out of v1 on purpose, and must not be decided by accident: [goal-policies.md](wiki/decisions/goal-policies.md), "Not in v1".

## 2. Words

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). [GLOSSARY.md](../GLOSSARY.md).

## 3. Files in the home

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). `repo.yaml` for users: [README.md](../README.md), "repo.yaml". Its schema is pinned by `test/unit/schema-files.test.ts`, executors and fallback by `test/unit/executors.test.ts`, setup by `test/integration/workspace.test.ts`, `test/integration/checks.test.ts` and `test/e2e/setup.test.ts`, the github tracker by `test/integration/tracker-github.test.ts`. Why: [goals-and-executors.md](wiki/decisions/goals-and-executors.md), [setup.md](wiki/decisions/setup.md), [rebuild-rulings.md](wiki/decisions/rebuild-rulings.md) R10–R12, R16.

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

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). The layout and its rules: [AGENTS.md](../AGENTS.md); purity by `test/unit/purity.test.ts`, the registries by `test/unit/adapters-registry.test.ts`, `test/unit/vocab.test.ts` and `test/unit/harness-registry.test.ts`. The release: [release.md](wiki/release.md).

## 15. Tests

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). Where a test goes: [AGENTS.md](../AGENTS.md). The golden runner: [test/golden/README.md](../test/golden/README.md).

## Readings taken

Retired 2026-12-15 ([docs-layout.md](wiki/decisions/docs-layout.md)). [readings.md](wiki/decisions/readings.md).
