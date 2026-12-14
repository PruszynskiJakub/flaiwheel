# CI as a wait: `$pr-ci-passed` (C1–C8)

Status: decided by the owner, 2026-12-14. Settles item **P** of [goal-policies.md](goal-policies.md) "Not in v1" for CI: polled, never fed by webhook. Landing steps 1–3 are done (SPEC, code, GOLDENS 19); step 4 waits for a release that carries the entry. What is unconfirmed: [NOTES.md](../../../NOTES.md), "Code behind SPEC".

## Context

flaiwheel runs a home's checks itself, in a fresh checkout at the branch head (`run: tests`). A repo's CI is a second verdict that flaiwheel can't reproduce locally: its matrix, its services and its secrets, and its slow suites. flaiwheel's own home is the first case. Its `tests` check is `bun run test:local`, while `test:e2e` (several minutes) runs only in `.github/workflows/ci.yml`. AGENTS.md wants e2e green before a merge to main, and nothing in the policy holds `ready` on it.

The grammar already has what a reaction to CI needs. A wait that fails sends the issue back through `if-fails:`, as `comments` does for an open PR comment. A wait that holds unblocks every goal that `requires:` it. And a wait that `ready` requires, directly or through others, takes the PR back to draft when it stops holding (R20). So CI is one new wait entry with no change to the grammar or the kernel.

## Decision

| # | Ruling |
|---|---|
| **C1** the entry | `$pr-ci-passed`, a **wait** (`wait-for:`). It watches the CI results reported on the issue's PR's head commit and holds once CI passed there. Not named `$pr-checks-…`, because **check** is `run:`'s word (SPEC §2). |
| **C2** value and states | The value is keyed by PR number: `{ head, runs: [{ name, state, url }] }`, with `state` one of `pending`, `passed`, `failed`. **failed** if any run failed, even while others are pending (fail fast). **pending** if there are no runs, or any is pending. **holds** when every run passed. Results always belong to the PR's current head, so a result for an older commit is never read. After a push the value starts again at that head, so it is pending until CI reports. |
| **C3** polled | Read in the tick's observe phase, like every other wait. Never fed by webhook: that would need an endpoint the world can reach, and a tick already reads the PR. |
| **C4** no runs means pending | A head with no CI result is pending, never holds. Right after a push, GitHub has not yet registered the workflows, so "none" can't mean "green". A repo with no CI therefore never passes the wait; the `wait` limit escalates it (SPEC §7). |
| **C5** every run counts | Every result on the head counts: each check run and each commit status. There is no filter for "required" runs, since that needs the base's protection rules, and the local forge has none. On GitHub, a run concluded `SUCCESS`, `NEUTRAL` or `SKIPPED` passed; one not yet `COMPLETED` is pending; any other conclusion failed (`FAILURE`, `TIMED_OUT`, `CANCELLED`, `ACTION_REQUIRED`, `STARTUP_FAILURE`, `STALE`). A commit status `SUCCESS` passed, `PENDING` or `EXPECTED` is pending, and `FAILURE` or `ERROR` failed. |
| **C6** the rework sees the failure | A failed CI run is a rework cause. `rework.md` gets one section per failed run: `## CI <name> failed on PR #<n> at <head>`, its URL, and for a GitHub Actions job the tail of its failed log (`gh run view --job <job-id> --log-failed`, last 100 lines, at most 16 KB, as for a check). While the job's workflow run is still going, which is the usual case once one job fails (C2 fails fast), that command refuses: the forge then reads the finished job's whole log (`gh api repos/<repo>/actions/jobs/<job-id>/logs`), and the rework quotes its last 100 lines (owner ruling, 2026-12-14). The brief's Rework line is `CI <name> failed at <head> (log tail in rework.md)`. The log is fetched once, the first tick a run is seen failed, and kept in the state, so `rework.md` stays a function of the journal and the state. A commit status has no log; its section has the URL only. When no log was read (a commit status, a log not readable yet), the Rework line ends `(details in rework.md)` and the section says why there is no tail, and that the forge gave no URL when it gave none (SPEC §10.2, 2026-12-14). |
| **C7** not in the built-ins | `story` and `hotfix` stay as they are: a home without CI would wait out its limit at every PR. A home with CI copies a built-in (`flaiwheel policy copy`) and adds `ci: { wait-for: $pr-ci-passed, requires: [pr], if-fails: code }`, then adds `ci` to `ready`'s `requires:`. The CI must run on draft PRs, because flaiwheel opens drafts and asks `ready` only after `ci` holds. A workflow that skips drafts reports nothing (C4), so the wait would never pass. |
| **C8** the local forge | `forge/prs/<n>.json` keeps CI results by head commit. `flaiwheel world ci <pr> <name> pending\|passed\|failed` sets one at the PR's current head (tests and the local forge only, refused on a github forge like every `world` command). A push leaves the new head with no results. |

## The local `tests` check stays

CI does not replace `run: tests`. The local check is fast, runs before review and the PR, and gives the coder a log it can rerun (`flaiwheel check tests`). CI is the world's verdict at the PR, later and slower. In flaiwheel's own home the split is `test:local` as the check and `test:e2e` in CI.

## Landing

1. SPEC §2, §4.1, §5, §8.2, §10.2 and §11, with a recipe in POLICIES and the word in GLOSSARY (done with this ruling).
2. Code: `src/vocab/waits/pr-ci-passed.ts` (pure) and `.io.ts` (the reader), one line in each registry. `Forge` gains a CI read and the local forge's `world ci`. The github forge adds `statusCheckRollup` on the head commit to its one GraphQL read per tick, so it makes no extra `gh` call while CI is pending or green, and one `gh run view` per failed Actions job. The rework input carries C6's section. No change in `src/kernel/`.
3. GOLDENS 19 `story-ci`: a home copies `story` and adds `ci` as in C7. Steps: as story-happy up to `waiting ci for world` · `world: ci 1 e2e failed` · tick (a coder rework, its brief quoting `CI e2e failed`) · ticks to the second push (`ci` pending again at the new head) · `world: ci 1 e2e passed` · tick (`ready` taken). Then `world: ci 1 e2e failed` on the ready PR: back to draft and a rework (R20). The transcript is written on paper with the code.
4. flaiwheel's home copies `story` and `hotfix` with `ci` once a release carries the entry. The live home's loader would refuse `$pr-ci-passed` before then.

## Rejected

- **Webhooks.** They need a reachable endpoint and a second way into the journal, and the tick's one GraphQL read already sees CI.
- **Only the runs that branch protection requires.** This would mean extra reads of the base's protection rules, with no equivalent on the local forge, and a repo without protection would count nothing. Flaky optional jobs are the repo's to fix or mark `continue-on-error`.
- **No runs means holds, or holds after a grace period.** Either would take `ready` on a head CI has not seen yet. A grace period is a timing guess in the decider.
- **`with: { runs: [names] }` on the wait.** Waits take no `with:` in v1, so this would change the grammar for a case C4 and C5 already cover.
- **CI in the built-in `story`.** A home without CI would stall at every PR.
- **CI instead of `run: tests`.** See "The local `tests` check stays".
