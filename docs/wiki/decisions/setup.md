# Setup: a command run in every tree before anything runs in it (R19)

Status: decided by the owner, 2026-12-08 (ruling R19). Where main is behind [SPEC.md](../../SPEC.md): [NOTES.md](../../../NOTES.md), "Code behind SPEC".

## Context

A home folded installation into its checks (`tests: bun install --frozen-lockfile && bun run test:local`), and nothing prepared a run's worktree or copy, so an agent started with no dependencies: it spent run time installing, or ran the tests and failed on a missing package.

## Decision

1. **Why.** Both: agent runs start ready (they can run the tests without spending run time on installing), and a check's command and log are only about the check.
2. **Where and when.** Setup runs in every tree flaiwheel prepares, every time it hands one over: before each check (in its fresh checkout), before each run in a copy, and before *each* run in the worktree, not only when it is created: a rework or an `update-branch` may change the lockfile, and a repeat setup on a ready tree is near-free. No per-goal knob.
3. **Setup fails before a run.** The run launches anyway. `run.started` records `setup: { ok, log }`; the brief carries one line, `Setup failed (exit <n>): log at runs/<run>/setup.log; fix it if your work needs it.`, so the brief stays a function of the journal. No `cannot launch`, no new journal kind.
4. **Setup fails before a check.** The check fails: `evidence { ok: false }`, its one log starts with setup's output and ends `setup failed (exit <n>); <check> not run`, and `detail` gets `setup: false`. The existing `if-fails:` edge (was `rework:`) routes it; the `rework.md` cause reads `check <name> at <tree>: setup failed`. N checks give N failed evidences; no dedup.
5. **Shape.** One optional top-level string in `repo.yaml`, beside `checks:`: `setup: bun install --frozen-lockfile`, run with `sh -c` from the tree's root. Absent, nothing changes (no field on `run.started`, no brief line). Not a list, not per check: a home-level fact, reviewed with the home. A non-string is a load refusal. New §2 word **setup**: "a command from `repo.yaml` `setup:`, run in every tree flaiwheel prepares before anything runs in it."
6. **Execution.** Before a run: synchronously in the tick's Launch step, after the workspace is prepared and before the input files, the brief and `run.started`; not counted in the run's `time`; its log `runs/<run>/setup.log`, capped at 64 KB, the tail kept. Before a check: in the check's checkout just before the command, one shared log. A 10-minute time limit of its own (the check's command still gets its full 10 minutes); a timeout is a failure (`setup timed out after 600000 ms`). Its env is that of the check or run it serves (a check's includes `FLAIWHEEL_CHECK`).
7. **Clean tree.** The runtime compares `git status --porcelain` before and after setup; any path setup changed (a modified tracked file, an untracked file not ignored) is a setup failure: `setup left <n> changed paths: <first few>`. Ignored files (`node_modules/`) are fine. It applies in every tree, and nothing is reverted. Before and after, because a worktree may already hold a previous run's uncommitted files.
8. **Landing.** `repo.md` shows the setup command beside the checks. `flaiwheel init` writes no `setup:`. No GOLDENS scenario: no new policy path.

## Rejected

- **Not launching, or failing the run, when setup fails.** A broken lockfile is exactly what a rework run may be sent to fix; refusing to launch would leave nobody to fix it. The run is told, and decides whether its work needs setup.
- **Setup as its own policy goal.** It is a fact of the home, the same for every policy and every goal; a goal would put it in every policy's graph and the journal's states for no decision.
- **A list, or setup per check.** One command covers the case; a home that needs more writes `a && b`. Per-check setup would bring back the coupling of installing and checking that setup removes.
- **Async setup with a "preparing" state.** It would add a run phase the kernel must know; a synchronous setup in Launch keeps the kernel unchanged and stays outside the run's time.
- **Setup only when the worktree is created.** A rework or an `update-branch` may change the lockfile on an existing worktree; running it each time is near-free on a ready tree.

## Readings taken in the build

- `run.started.setup` carries a `reason` beside `{ ok, log }` (`exit <n>`, `timed out after <ms> ms`, `left <n> changed paths`), so the brief's line reads `Setup failed (<reason>): …` and stays a function of the journal for a failure with no exit code; a check's log ends `setup failed (<reason>); <check> not run` the same way.
- The brief names the log by its full path (`<state>/runs/<run>/setup.log`), as it names every other file.
- The clean-tree comparison is of `git status` lines: a path already dirty before setup that setup changes again shows the same line and is not caught.
