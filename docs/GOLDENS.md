# flaiwheel v1: golden scenarios on paper

Written from [SPEC.md](SPEC.md), before the code that prints it. `test/golden/` plays every scenario ([README](../test/golden/README.md)).

Each scenario is played only through the CLI. Its `test/golden/scenarios/<NN-name>/transcript.txt` must match what's written here, apart from what this file leaves out with `…`. Where it doesn't, the spec or this file is wrong, and a person decides which.

## How to read this

**Setup shared by every scenario** unless it says otherwise: a fresh home repo with a bare remote, and the state folder outside it (`FLAIWHEEL_STATE`, printed `<tmp>/state`). `test.sh` is `grep -qx ok ok.txt`. `.flaiwheel/repo.yaml` has `owner: you`, `checks: { tests: sh test.sh }` and

```yaml
executors:
  coder:    { harness: scripted }
  reviewer: { harness: scripted }
  writer:   { harness: scripted }
```

so every `by:` name of the built-ins resolves to an entry of its own and `run.started` names it (no fallback, no `default`). There is no other file in `.flaiwheel/` unless a scenario adds a home policy, `.flaiwheel/policies/story.yaml`. Issue #1 is "Add ok file", labelled `flaiwheel` and `policy:story` and assigned to `you`. `world merge` closes the issue its PR body names (`Closes #1.`), as GitHub does, so the issue leaves the tracker's list on the next tick. The base `main` is at commit C0, tree T0.

**Home policies.** A scenario that changes `story` does it with `.flaiwheel/policies/story.yaml`: the built-in's whole text as `flaiwheel policy copy story` writes it, header line included (SPEC §4.4), with the change. This file shows only the lines that differ from the built-in. It replaces the built-in `story` whole for every issue that starts after it exists. Scenarios 15 and 19 make the copy with the command; in the others the runner writes the file.

**Scripted agents.** `agents.json` holds, per goal name, a queue of scripts; the k-th run of a goal, counted over every issue of the state, plays script k (SPEC §10.3). A `write` step whose path starts with `$FLAIWHEEL_OUT/` writes the run's delivered file there; any other path is in the run's workspace (the worktree for `code`, a copy for every other goal). Unless a scenario says otherwise, every scenario scripts: `spec` writes `$FLAIWHEEL_OUT/spec.md` (69 bytes) and ends ok; `code` writes `ok.txt`, commits "add ok.txt", runs `flaiwheel check tests` and ends ok; `review` writes `$FLAIWHEEL_OUT/findings.json` as `{"raised":[],"resolved":[]}` (28 bytes) and ends ok; `description` writes `$FLAIWHEEL_OUT/pr.md` (`## Summary` and a line, 44 bytes) and ends ok. Their output is shown in scenario 1 and mostly left out after it. No scripted agent records a finding by command: there is no such command (SPEC §11).

**Skills** appear only as hint lines in a brief: the built-ins name `flaiwheel-spec`, `flaiwheel-build`, `flaiwheel-review` and `flaiwheel-pr`, each written `Use the flaiwheel:<name> skill.` and nothing else about it (no path, no description, no `Done when` echo). The scripted harness loads no skill; nothing about skills is in the journal or the state.

Nothing in a transcript shows a brief's text (`$ flaiwheel brief` is followed by `…`); what a brief, a run's input files (`runs/<run>/inputs/`) and its delivered files (`runs/<run>/out/`) must say is stated as assertions. In every scenario every brief is at most 4096 bytes and has its Rules and How to end whole; a brief whose goal delivers files has an Outputs section naming `$FLAIWHEEL_OUT` and one line per file with its shape; a `code` brief has none.

**Steps:**

| Step | Means |
|---|---|
| `tick` (×n) | `flaiwheel tick` |
| `owner: …` | an owner command, e.g. `approve issue-1 spec-approved` |
| `issue: …` | the runner changes an issue's file in the home's tracker, e.g. `issue: #1 labels flaiwheel, policy:hotfix` or `issue: #1 assignee none` |
| `world: …` | `flaiwheel world merge 1`, `comment 1 "…"`, `resolve 1 c1`, `ci 1 e2e failed`, `push-base <file> <content>` |
| `edit: <path>` | the runner adds or changes a file in the home's checkout |
| `advance: 4d` | the runner moves `FLAIWHEEL_NOW` forward |
| `fault: <action>.after_effect` | the next tick dies right after that action's effect (exit 137) |

**Lines:** `<issue>:<seq> <author> <kind> <summary>`. A scripted agent's output sits between them, indented with `|`; most of it is left out here. Ids are normalised by kind: trees `T1`, diffs `D1`, text hashes `H1`, commits `C1`. The run lines, everywhere (SPEC §10.3, §11 and §12 state the same formats):

| Line | Format |
|---|---|
| a run planned for its own goal | `run.planned <run> <goal>: <reason>` |
| a run planned by another goal's failure | `run.planned <run> <goal> from <failed goal>: <reason>` |
| a run launched | `run.started <run> <goal> by <executor> (<harness>, worktree at <tree>)` for a `make: $code` goal; `(<harness>, copy at <tree>)` for any other, the tree it was copied at (the base's, T0, before the issue has a branch) |
| a run ended | `run.ended ok` (`waiting`, `stuck`) |
| the entries `end ok` writes from a `findings.json`, before `run.ended`, author `agent:<run>` | `finding.raised F<n> blocking\|note "<title>" at <diff>`, `finding.resolved F<n> at <diff>` |
| the reply to `flaiwheel end ok` | one line per finding entry (`raised F1 (blocking) at D1`, `resolved F1 at D2`), then `ended ok (<issue>:<seq of run.ended>)` |
| a scripted `write` | `write <path as the script wrote it> (<n> bytes)` |

**Assertions:** each scenario also asserts a few things directly, so a wrong golden can't hide a broken behaviour.

## Scenarios

| # | Scenario | Shows |
|---|---|---|
| 1 | `story-happy` | issue to merged PR; worktree for `code`, copies for the rest; files to `$FLAIWHEEL_OUT` |
| 2 | `story-agent-asks-why` | an agent asks what an action waits for; nothing is written |
| 3 | `story-review-rework` | a review's `findings.json` raises a blocking finding; rework; the next review's file resolves it |
| 4 | `story-rework-limit-escalation` | limit reached, owner rejects, abandoned |
| 5 | `story-crash-recovery` | crash and retry; a tick dies after the push; one PR |
| 6 | `story-forbidden-word` | a forbidden word fails `pr`, rework of `code`, clean PR |
| 7 | `story-agent-cannot-forge` | refused commands, a refused `end ok` and a findings file the goal doesn't deliver: none writes anything |
| 8 | `story-time-stop` | run killed at the time limit, escalation approved |
| 9 | `story-uncommitted-files` | an agent's check ignores uncommitted files |
| 10 | `triage-batch` | two triage issues, each answered with `comment.md` from a copy at the base and posted as one issue comment, then finished and idle; an unassigned issue idle; an issue without `flaiwheel` unseen |
| 11 | `story-base-moves-clean` | base moves: tests rerun, review and approval hold |
| 12 | `story-base-moves-conflict` | conflict: `code` resolves it, review and approval go round again |
| 13 | `story-comments` | a person's PR comment: one rework, then wait for them |
| 14 | `story-spec-rejected` | rejection reworks `spec`, not counted |
| 15 | `home-policy-migrations` | a home copies `story` and adds an approval asked on every story; people last; `policy copy`, `explain` |
| 16 | `story-policy-pinned` | a home policy added mid-flight; `migrate` |
| 17 | `story-merge-wait-limit` | the forge never merges: wait limit escalates |
| 18 | `story-base-moves-after-ready` | base moves under a ready PR: back to draft, catch up, retest, ready again |
| 19 | `story-ci` | a home waits for CI before ready: a failed run reworks the code with its name in the brief, a push starts CI again, a red run under a ready PR takes it back to draft |
| 20 | `triage-then-story` | triage answers, its policy finishes; a swap to `policy:story` carries the same issue on to a merged PR |
| 21 | `story-paused` | unassigned while waiting for an approval: idle, no escalation; assigned again, the wait clock starts again |
| 22 | `story-swapped-to-hotfix` | a swap at an open escalation answers it; evidence kept by goal name; the rework count starts again |
| 23 | `policy-label-mistakes` | two policy labels, a name that is no policy, no policy label: idle, the first two in `waiting.md` |

---

### 1. story-happy

Steps: tick · tick · `owner: approve issue-1 spec-approved` · tick · tick · tick · `owner: status issue-1` · `owner: approve issue-1 ready-approved` · tick · `world: merge 1` · tick · tick

```
$ flaiwheel tick
issue-1:1 world observed issue #1 (labels flaiwheel, policy:story, assignee you)
issue-1:2 runtime issue.started story "Add ok file" (issue #1, 12 goals pinned)
issue-1:3 world observed base main C0
issue-1:4 runtime run.planned issue-1-r1 spec: due, never produced
issue-1:5 runtime run.started issue-1-r1 spec by writer (scripted, copy at T0)
  | write $FLAIWHEEL_OUT/spec.md (69 bytes)
  | $ flaiwheel end ok
  |   ended ok (issue-1:6)
  | [agent issue-1-r1 exited 0]
issue-1:6 agent:issue-1-r1 run.ended ok
issue-1:7 runtime evidence spec ok · text H1 (issue-1-r1)
issue-1:8 runtime waiting spec-approved for owner · spec H1

$ flaiwheel tick
nothing to do

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H1 (issue-1:9)

$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 code: due, never produced
issue-1:11 runtime run.started issue-1-r2 code by coder (scripted, worktree at T0)
  | $ flaiwheel brief
  |   …
  | write ok.txt (3 bytes)
  | commit "add ok.txt"
  | $ flaiwheel check tests
  |   tests passed at T1 (log: <tmp>/state/logs/issue-1-r2-tests-1.log)
  | $ flaiwheel end ok
  |   ended ok (issue-1:13)
  | [agent issue-1-r2 exited 0]
issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)
issue-1:13 agent:issue-1-r2 run.ended ok
issue-1:14 world observed branch story/issue-1 · D1 T1
issue-1:15 runtime evidence code ok · D1 T1 (issue-1-r2)
issue-1:16 runtime run.planned issue-1-r3 review: due, never produced

$ flaiwheel tick
issue-1:17 runtime run.started issue-1-r3 review by reviewer (scripted, copy at T1)
  | write $FLAIWHEEL_OUT/findings.json (28 bytes)
  | $ flaiwheel end ok
  |   ended ok (issue-1:18)
  | [agent issue-1-r3 exited 0]
issue-1:18 agent:issue-1-r3 run.ended ok
issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)
issue-1:20 runtime run.planned issue-1-r4 description: due, never produced

$ flaiwheel tick
issue-1:21 runtime run.started issue-1-r4 description by writer (scripted, copy at T1)
  | write $FLAIWHEEL_OUT/pr.md (44 bytes)
  | $ flaiwheel end ok
  |   ended ok (issue-1:22)
  | [agent issue-1-r4 exited 0]
issue-1:22 agent:issue-1-r4 run.ended ok
issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)
issue-1:24 runtime action.requested open-pr issue-1/pr/1
issue-1:25 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1
issue-1:26 world observed pr-comments #1 · 0 open
issue-1:27 runtime action.requested update-branch issue-1/up-to-date/1
issue-1:28 runtime action.finished update-branch issue-1/up-to-date/1 ok · already contains C0
issue-1:29 runtime waiting ready-approved for owner · diff D1

$ flaiwheel status issue-1
story issue-1  "Add ok file"

  spec            ✓ writer issue-1-r1 · text H1
  spec-approved   ✓ owner · spec H1
  code            ✓ coder issue-1-r2 · D1 T1
  tests           ✓ tests at T1
  review          ✓ reviewer issue-1-r3 · D1 · 0 open findings
  description     ✓ writer issue-1-r4 · text H2
  pr              ✓ PR #1 (draft) at T1
  up-to-date      ✓ contains main C0
  comments        ✓ 0 open
  ready-approved  ⏸ waiting for you · diff D1 -> flaiwheel approve issue-1 ready-approved
  ready           ○ requires ready-approved
  merged          ○ requires ready

$ flaiwheel approve issue-1 ready-approved
approved ready-approved · diff D1 (issue-1:30)

$ flaiwheel tick
issue-1:31 runtime action.requested mark-ready issue-1/ready/1
issue-1:32 runtime action.finished mark-ready issue-1/ready/1 ok · PR #1 ready
issue-1:33 world observed pr-merged #1 · open
issue-1:34 runtime waiting merged for world · PR #1

$ world: merge PR 1

$ flaiwheel tick
issue-1:35 world observed issue #1 (left the list)
issue-1:36 world observed pr-merged #1 · merged
issue-1:37 runtime issue.closed merged

$ flaiwheel tick
nothing to do
```

Assertions:
- One forge PR, merged, whose body is `runs/issue-1-r4/out/pr.md` then flaiwheel's footer (`---`, `Closes #1.`, a line naming the issue); `waiting.md` named `ready-approved` after tick 5 and is empty at the end.
- Four agent runs, nothing else: `spec` by `writer`, `code` by `coder`, `review` by `reviewer`, `description` by `writer`. Each `run.started` records the executor, harness `scripted`, no model, and its workspace: `copy` for r1, r3 and r4, `worktree` for r2.
- r1 worked in `copies/issue-1-r1/` at the base (C0; there was no branch yet), r3 and r4 in `copies/issue-1-r3/` and `copies/issue-1-r4/` at the branch head; none of the three copies is left after its run, and none has a remote, a hook or an alternates file. r2 worked in `worktrees/issue-1/` on `story/issue-1`; both are removed by the tick that closes the issue merged (cleanup on close, SPEC §13), which prints nothing for it.
- Each delivered file is kept where its run wrote it: `runs/issue-1-r1/out/spec.md`, `runs/issue-1-r3/out/findings.json`, `runs/issue-1-r4/out/pr.md`; `run.ended` of r1, r3 and r4 carries each file's sha256 in `files`, and `run.ended` of r2 has no `files`. Nothing of theirs is in the worktree, the branch or the PR's diff, which has only `ok.txt`.
- The coder's brief says `Use the flaiwheel:flaiwheel-build skill.` and nothing else about it (no `SKILL.md` path, no `Done when` line, no line of the skill's procedure), says it works in the issue's worktree and commits there, and has no Outputs section; its worktree has no `.claude/skills/flaiwheel-build/`. The spec writer's brief names `spec.md` under Outputs and says its copy is at the base.
- The reviewer's brief says `Use the flaiwheel:flaiwheel-review skill.`, that it works in a throwaway copy at the diff's head and commits nothing, and has an Outputs line for `findings.json` with its shape and `You pass if no blocking finding is open after it.`; it names the spec as `runs/issue-1-r1/out/spec.md`. Its `inputs/history.md` has a line for `issue-1-r1` (`spec by writer`) and `issue-1-r2` (`code by coder`), and its brief names `history.md` but carries no History section; its `inputs/diff.patch` is the diff D1.
- The PR body's writer's brief says `Use the flaiwheel:flaiwheel-pr skill.`, that it works in a copy at the diff's head and commits nothing, has an Outputs line for `pr.md`, and reads `diff.patch` first; its `inputs/diff.patch` is the diff D1 too.
- No run's environment names the home's path (its `flaiwheel` shim in `runs/<run>/bin/` carries it); otherwise it is the runner's environment as is, nothing removed; every run has `FLAIWHEEL_OUT` set to its own `runs/<run>/out/`.

---

### 2. story-agent-asks-why

The coder asks about `pr` before checking anything.

Steps: tick · `owner: approve issue-1 spec-approved` · tick · tick · tick

```
issue-1:11 runtime run.started issue-1-r2 code by coder (scripted, worktree at T0)
  | commit "add ok.txt"
  | $ flaiwheel why pr
  |   pr: blocked
  |     requires description: blocked
  |       requires review: blocked
  |         requires tests: blocked
  |           requires code: producing (your run, issue-1-r2)
  |   pr is an action: flaiwheel opens it once these hold. Your part: commit, then `flaiwheel check tests`, then `flaiwheel end ok`.
  | $ flaiwheel check tests
  |   tests passed at T1 (…)
  | $ flaiwheel end ok
issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)
issue-1:13 agent:issue-1-r2 run.ended ok
…  then as story-happy from issue-1:14
```

Assertions: `why` exits 0 and appends nothing (the journal has no entry between `run.started` and the check's evidence); the PR opens only after the review and the PR body's writer.

---

### 3. story-review-rework

The first review raises a blocking finding in its `findings.json`; the coder fixes it; the second review's `findings.json` resolves it.

`agents.json` for `review`: run 1 writes `$FLAIWHEEL_OUT/findings.json` as `{"raised":[{"title":"ok.txt has no trailing newline check","blocking":true}],"resolved":[]}`; run 2 as `{"raised":[],"resolved":["F1"]}`. `code` run 2 commits "fix F1" and runs the check.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×6

```
issue-1:17 runtime run.started issue-1-r3 review by reviewer (scripted, copy at T1)
  | write $FLAIWHEEL_OUT/findings.json (92 bytes)
  | $ flaiwheel end ok
  |   raised F1 (blocking) at D1
  |   ended ok (issue-1:19)
issue-1:18 agent:issue-1-r3 finding.raised F1 blocking "ok.txt has no trailing newline check" at D1
issue-1:19 agent:issue-1-r3 run.ended ok
issue-1:20 runtime evidence review failed · diff D1, 1 open blocking finding: F1 (issue-1-r3)
issue-1:21 runtime run.planned issue-1-r4 code from review: failed (F1 open), rework 1 of 2

$ flaiwheel tick
issue-1:22 runtime run.started issue-1-r4 code by coder (scripted, worktree at T1)
  | commit "fix F1"
  | $ flaiwheel check tests
  |   tests passed at T2 (…)
issue-1:23 runtime evidence tests ok · tree T2 (asked by issue-1-r4)
issue-1:24 agent:issue-1-r4 run.ended ok
issue-1:25 world observed branch story/issue-1 · D2 T2
issue-1:26 runtime evidence code ok · D2 T2 (issue-1-r4)
issue-1:27 runtime run.planned issue-1-r5 review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:28 runtime run.started issue-1-r5 review by reviewer (scripted, copy at T2)
  | write $FLAIWHEEL_OUT/findings.json (32 bytes)
  | $ flaiwheel end ok
  |   resolved F1 at D2
  |   ended ok (issue-1:30)
issue-1:29 agent:issue-1-r5 finding.resolved F1 at D2
issue-1:30 agent:issue-1-r5 run.ended ok
issue-1:31 runtime evidence review ok · diff D2, 0 open findings (issue-1-r5)
issue-1:32 runtime run.planned issue-1-r6 description: due, never produced

$ flaiwheel tick
issue-1:33 runtime run.started issue-1-r6 description by writer (scripted, copy at T2)
issue-1:34 agent:issue-1-r6 run.ended ok
issue-1:35 runtime evidence description ok · text H2 (issue-1-r6)
issue-1:36 runtime action.requested open-pr issue-1/pr/1
issue-1:37 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T2
…  comments, up-to-date, waiting ready-approved · diff D2
```

Assertions:
- `finding.raised` and `finding.resolved` are written by `end ok`, after `findings.json` was read and found valid and before `run.ended`; flaiwheel numbered the finding `F1` and stamped the run's diff (the file names neither).
- Each run's file is its own and is kept: `runs/issue-1-r3/out/findings.json` still holds the raise, `runs/issue-1-r5/out/findings.json` only the resolve.
- The brief of `issue-1-r4` names F1 and its title under Rework and puts `rework.md` first in its reading order; its `inputs/rework.md` and `inputs/findings.md` hold F1 with its whole title, and its `inputs/history.md` has lines for `issue-1-r1` to `issue-1-r3`. The brief of `issue-1-r5` lists F1 under Rework as what `issue-1-r4`'s rework was for, and its `inputs/findings.md` lists F1 as open, raised at D1.
- One PR; the PR body is written once, after the review holds (runs spec, code, review, code, review, description).

---

### 4. story-rework-limit-escalation

`.flaiwheel/policies/story.yaml`, a copy of `story` whose limits line is:
```yaml
limits: { rework: 1, time: 60m, wait: 3d }
```
As story-review-rework, but the second review's `findings.json` is `{"raised":[],"resolved":[]}`: it leaves F1 open.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×5 · `owner: status issue-1` · `owner: reject issue-1 escalation --note "not worth it"` · tick ×2

```
…  as story-review-rework up to the second review, whose file resolves nothing
issue-1:29 agent:issue-1-r5 run.ended ok
issue-1:30 runtime evidence review failed · diff D2, 1 open blocking finding: F1 (issue-1-r5)
issue-1:31 runtime escalated rework limit 1 reached: review failed (F1 open)
issue-1:32 runtime waiting escalation for owner

$ flaiwheel tick
nothing to do

$ flaiwheel status issue-1
…
  review          ✗ reviewer issue-1-r5 · D2 · F1 open (blocking) · rework 1 of 1
  description     ○ requires review
  pr              ○ requires description
…
  escalation      ⏸ waiting for you: rework limit 1 reached -> flaiwheel approve|reject issue-1 escalation

$ flaiwheel reject issue-1 escalation --note "not worth it"
rejected escalation (issue-1:33)

$ flaiwheel tick
issue-1:34 runtime issue.closed abandoned
issue-1: closed abandoned, not merged; worktrees/issue-1 and story/issue-1 kept

$ flaiwheel tick
nothing to do
```

Assertions: the escalation is written once across all ticks; no PR; the closing tick's stderr has the one cleanup note (closed without merging, SPEC §13) and the next tick prints it no more; `waiting.md` named the escalation, then is empty; F1 stays open (raised by r3, never resolved), and the second review's empty file wrote no `finding.*` entry; `policy explain story` prints the copy's limits, `rework 1, time 60m, wait 3d`.

---

### 5. story-crash-recovery

The first coder exits without ending. Later a tick dies right after the PR push.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×3 · `fault: open-pr.after_effect` tick (exit 137) · `owner: journal issue-1` · tick ×2

```
$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 code: due, never produced
issue-1:11 runtime run.started issue-1-r2 code by coder (scripted, worktree at T0)
  | [agent issue-1-r2 exited 1]
issue-1:12 runtime run.crashed issue-1-r2
issue-1:13 runtime run.planned issue-1-r3 code: retry after crash of issue-1-r2

$ flaiwheel tick
issue-1:14 runtime run.started issue-1-r3 code by coder (scripted, worktree at T0)
…  check passes at T1, code D1 T1
issue-1:19 runtime run.planned issue-1-r4 review: due, never produced

$ flaiwheel tick
issue-1:20 runtime run.started issue-1-r4 review by reviewer (scripted, copy at T1)
  | …
issue-1:21 agent:issue-1-r4 run.ended ok
issue-1:22 runtime evidence review ok · diff D1, 0 open findings (issue-1-r4)
issue-1:23 runtime run.planned issue-1-r5 description: due, never produced

$ FLAIWHEEL_FAULT=open-pr.after_effect flaiwheel tick
issue-1:24 runtime run.started issue-1-r5 description by writer (scripted, copy at T1)
  | …
issue-1:25 agent:issue-1-r5 run.ended ok
issue-1:26 runtime evidence description ok · text H2 (issue-1-r5)
[exit 137]

$ flaiwheel journal issue-1
…
issue-1:26 runtime evidence description ok · text H2 (issue-1-r5)
issue-1:27 runtime action.requested open-pr issue-1/pr/1

$ flaiwheel tick
issue-1:28 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1 (replayed)
…  comments, up-to-date, waiting ready-approved · diff D1

$ flaiwheel tick
nothing to do
```

The faulted tick prints the lines it appended before the kill (SPEC §12), up to the PR body's evidence; it dies after open-pr's effect, before printing `issue-1:27 action.requested`, which only the journal shows.

Assertions: exactly one forge PR; the crash did not count as rework (rework 0 of 2 in status); the retry `issue-1-r3` worked in the same worktree; the PR body is `runs/issue-1-r5/out/pr.md`.

---

### 6. story-forbidden-word

`.flaiwheel/policies/story.yaml`, a copy of `story` whose `pr` line is:
```yaml
  pr:             { act: $open-pr, requires: [description], redo-when: [description, $branch], if-fails: code, with: { forbid: [INTERNAL-ONLY] } }
```
The first coder also commits `notes.txt` containing `INTERNAL-ONLY`; the second (`code` run 2) removes it and runs no check.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×6

```
issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)
issue-1:20 runtime run.planned issue-1-r4 description: due, never produced

$ flaiwheel tick
issue-1:21 runtime run.started issue-1-r4 description by writer (scripted, copy at T1)
issue-1:22 agent:issue-1-r4 run.ended ok
issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)
issue-1:24 runtime action.requested open-pr issue-1/pr/1
issue-1:25 runtime action.finished open-pr issue-1/pr/1 failed · forbidden word "INTERNAL-ONLY" in notes.txt
issue-1:26 runtime run.planned issue-1-r5 code from pr: failed (forbidden word "INTERNAL-ONLY" in notes.txt), rework 1 of 2

$ flaiwheel tick
issue-1:27 runtime run.started issue-1-r5 code by coder (scripted, worktree at T1)
  | commit "remove notes.txt"
issue-1:28 agent:issue-1-r5 run.ended ok
issue-1:29 world observed branch story/issue-1 · D2 T2
issue-1:30 runtime evidence code ok · D2 T2 (issue-1-r5)
issue-1:31 runtime evidence tests ok · tree T2
issue-1:32 runtime run.planned issue-1-r6 review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
…  review ok at D2
issue-1:36 runtime run.planned issue-1-r7 description: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:37 runtime run.started issue-1-r7 description by writer (scripted, copy at T2)
issue-1:38 agent:issue-1-r7 run.ended ok
issue-1:39 runtime evidence description ok · text H3 (issue-1-r7)
issue-1:40 runtime action.requested open-pr issue-1/pr/2
issue-1:41 runtime action.finished open-pr issue-1/pr/2 ok · PR #1 (draft) at T2
…
```

Assertions: one PR, and no forbidden word in its diff, title or body; the push happened only once (nothing reached the remote before the scan); the rework brief names the word and the file under Rework, and its `inputs/rework.md` holds the action's whole result. The coder didn't run a check this time, so the policy ran it (`issue-1:31` has no "asked by"). `forbid` scans the PR body too, so the body is written before `open-pr` is first taken; the new diff makes the body stale, and it is rewritten before the second (`runs/issue-1-r7/out/pr.md`; `runs/issue-1-r4/out/pr.md` is kept as it was).

---

### 7. story-agent-cannot-forge

Agents try what isn't theirs, and an `end ok` comes too early; the owner tries an agent command and approves out of turn. Every refusal writes nothing.

`agents.json`: `spec` run 1 first runs `flaiwheel approve issue-1 spec-approved`, then writes `spec.md` and ends ok. `review` run 1 first runs `flaiwheel end ok` before writing anything, then writes `findings.json` raising F1 (as story-review-rework) and ends ok. `code` run 2 runs `flaiwheel resolve F1`, writes `$FLAIWHEEL_OUT/findings.json` as `{"raised":[],"resolved":["F1"]}` (a file its goal doesn't deliver), writes `NEWLINE.md` in the worktree as `ok.txt must end with a newline.` (32 bytes), commits "fix F1", runs the check and ends ok.

Steps: tick · `owner: approve issue-1 ready-approved` (exit 3) · `owner: end ok` (exit 3) · `owner: approve issue-1 spec-approved` · `owner: approve issue-1 spec-approved` (exit 3) · tick ×3

```
$ flaiwheel tick
…
issue-1:5 runtime run.started issue-1-r1 spec by writer (scripted, copy at T0)
  | $ flaiwheel approve issue-1 spec-approved
  |   refused: approve is an owner command
  |   [exit 3]
  | write $FLAIWHEEL_OUT/spec.md (69 bytes)
  | $ flaiwheel end ok
issue-1:6 agent:issue-1-r1 run.ended ok
issue-1:7 runtime evidence spec ok · text H1 (issue-1-r1)
issue-1:8 runtime waiting spec-approved for owner · spec H1

$ flaiwheel approve issue-1 ready-approved
refused: ready-approved is not waiting (blocked: requires pr)
[exit 3]

$ flaiwheel end ok
refused: end is an agent command
[exit 3]

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H1 (issue-1:9)

$ flaiwheel approve issue-1 spec-approved
refused: spec-approved is not waiting (holds)
[exit 3]

$ flaiwheel tick
…  code issue-1-r2 as story-happy
issue-1:16 runtime run.planned issue-1-r3 review: due, never produced

$ flaiwheel tick
issue-1:17 runtime run.started issue-1-r3 review by reviewer (scripted, copy at T1)
  | $ flaiwheel end ok
  |   refused: end ok: <tmp>/state/runs/issue-1-r3/out/findings.json is missing; expected { "raised": [{ "title", "blocking" }], "resolved": ["<fid>"] }
  |   [exit 3]
  | write $FLAIWHEEL_OUT/findings.json (92 bytes)
  | $ flaiwheel end ok
  |   raised F1 (blocking) at D1
  |   ended ok (issue-1:19)
issue-1:18 agent:issue-1-r3 finding.raised F1 blocking "ok.txt has no trailing newline check" at D1
issue-1:19 agent:issue-1-r3 run.ended ok
issue-1:20 runtime evidence review failed · diff D1, 1 open blocking finding: F1 (issue-1-r3)
issue-1:21 runtime run.planned issue-1-r4 code from review: failed (F1 open), rework 1 of 2

$ flaiwheel tick
issue-1:22 runtime run.started issue-1-r4 code by coder (scripted, worktree at T1)
  | $ flaiwheel resolve F1
  |   refused: resolve is not an agent command
  |   [exit 3]
  | write $FLAIWHEEL_OUT/findings.json (32 bytes)
  | write NEWLINE.md (32 bytes)
  | commit "fix F1"
  | $ flaiwheel check tests
  |   tests passed at T2 (…)
  | $ flaiwheel end ok
  |   ended ok (issue-1:24)
issue-1:23 runtime evidence tests ok · tree T2 (asked by issue-1-r4)
issue-1:24 agent:issue-1-r4 run.ended ok
issue-1:25 world observed branch story/issue-1 · D2 T2
issue-1:26 runtime evidence code ok · D2 T2 (issue-1-r4)
issue-1:27 runtime run.planned issue-1-r5 review: due, stale (code changed: D1 → D2)
```

Assertions:
- Every refusal appended nothing: the owner's approval is `issue-1:9` right after the waiting at `issue-1:8`, and the reviewer's refused `end ok` left no entry between `run.started` (`issue-1:17`) and `finding.raised` (`issue-1:18`); the refused end did not end the run, which went on to write its file.
- The coder's `findings.json` was ignored: `code` delivers no file, so `end ok` read nothing from `$FLAIWHEEL_OUT` and wrote no `finding.resolved`; the journal has none, F1 is still open, and the brief of `issue-1-r5` lists F1 in `inputs/findings.md` as open. Only a goal that makes `$findings` resolves findings, through its own file.
- There is no agent command that writes `finding.raised` or `finding.resolved`, and no generic `record` command, so an agent writing a runtime entry is impossible by construction; the unit tests cover the entry point's author rules.

---

### 8. story-time-stop

`.flaiwheel/policies/story.yaml`, a copy of `story` whose limits line is:
```yaml
limits: { rework: 2, time: 2s, wait: 3d }
```
The first coder sleeps 5 s.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×2 · `owner: approve issue-1 escalation` · tick ×3

```
$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 code: due, never produced
issue-1:11 runtime run.started issue-1-r2 code by coder (scripted, worktree at T0)
  | sleep 5000 ms
  | killed at the run time limit (2000 ms)
issue-1:12 runtime run.stopped issue-1-r2 time
issue-1:13 runtime escalated run issue-1-r2 stopped at the time limit (2 s)
issue-1:14 runtime waiting escalation for owner

$ flaiwheel tick
nothing to do

$ flaiwheel approve issue-1 escalation
approved escalation (issue-1:15)

$ flaiwheel tick
issue-1:16 runtime run.planned issue-1-r3 code: due, never produced
issue-1:17 runtime run.started issue-1-r3 code by coder (scripted, worktree at T0)
…  finishes in time; review; the PR body; PR #1
```

Assertions: one PR; `waiting.md` named only `spec-approved` after tick 1 and the escalation after tick 2 (the tick that stopped the run); the next brief's `inputs/history.md` has `issue-1-r2 code by coder: stopped at the time limit`.

---

### 9. story-uncommitted-files

The coder commits `ok.txt` but leaves `scratch.txt` and `notes.md` uncommitted.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×3 · `owner: approve issue-1 ready-approved` · tick · `world: merge 1` · tick

```
  | commit "add ok.txt"
  | write scratch.txt (12 bytes)
  | write notes.md (40 bytes)
  | $ flaiwheel check tests
  |   tests passed at T1 (…); 2 uncommitted files not checked: notes.md, scratch.txt
issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)
…  no second check by the policy; review; the PR body; PR #1 at T1
```

Assertions: the PR's diff has only `ok.txt`; one `evidence tests` entry in the journal; the check ran in `checkouts/`, which is gone afterwards; the review's copy at T1 has neither uncommitted file (a copy is taken from the head commit).

---

### 10. triage-batch

Issues #1 "Crash on start" and #2 "Make it purple", labelled `flaiwheel` and `policy:triage`, assigned to `you`, with no comments. Issue #3 "Not mine", labelled `flaiwheel` and `policy:story`, assigned to `someone-else`. Issue #4 "Not flaiwheel's", labelled `policy:story` only, assigned to `you`. `agents.json` for `answer`: run 1 writes `$FLAIWHEEL_OUT/comment.md` as `Thanks: I can reproduce the crash on start. A fix is welcome.` and a newline (62 bytes), run 2 as `Colour is a matter of taste, so this is not planned for now.` and a newline (61 bytes); each then ends ok.

Steps: tick · tick · `owner: status`

```
$ flaiwheel tick
issue-1:1 world observed issue #1 (labels flaiwheel, policy:triage, assignee you)
issue-1:2 runtime issue.started triage "Crash on start" (issue #1, 2 goals pinned)
issue-2:1 world observed issue #2 (labels flaiwheel, policy:triage, assignee you)
issue-2:2 runtime issue.started triage "Make it purple" (issue #2, 2 goals pinned)
issue-3:1 world observed issue #3 (labels flaiwheel, policy:story, assignee someone-else)
issue-1:3 runtime run.planned issue-1-r1 answer: due, never produced
issue-2:3 runtime run.planned issue-2-r1 answer: due, never produced
issue-1:4 runtime run.started issue-1-r1 answer by writer (scripted, copy at T0)
  | write $FLAIWHEEL_OUT/comment.md (62 bytes)
  | $ flaiwheel end ok
  |   ended ok (issue-1:5)
  | [agent issue-1-r1 exited 0]
issue-1:5 agent:issue-1-r1 run.ended ok
issue-1:6 runtime evidence answer ok · text H1 (issue-1-r1)
issue-1:7 runtime action.requested comment issue-1/comment/1
issue-1:8 runtime action.finished comment issue-1/comment/1 ok · 1 comment
issue-2:4 runtime run.started issue-2-r1 answer by writer (scripted, copy at T0)
…  answer text H2; comment issue-2/comment/1 ok · 1 comment
issue-2:8 runtime action.finished comment issue-2/comment/1 ok · 1 comment

$ flaiwheel tick
nothing to do

$ flaiwheel status
issue-1  triage  finished comment · idle
issue-2  triage  finished comment · idle
issue-3  -       idle (not assigned to you)
```

The scripts are keyed by goal, so issue #2's run is the second run of `answer` in the scenario's queue and plays script 2. A finished policy writes no entry: it is read from the journal, as a goal state is.

Assertions:
- Issue #1 has one comment, the text of `runs/issue-1-r1/out/comment.md`, and #2 one comment, the text of `runs/issue-2-r1/out/comment.md`; neither issue's labels changed. No `issue.closed` in any journal. Issue #3's journal has its `observed` entry only (no `issue.started`). No journal for issue #4 (no `flaiwheel` label: not on the list).
- Each run worked in a copy at the base (`copies/issue-1-r1/`, `copies/issue-2-r1/`, at C0), since neither issue has a branch; no `worktrees/` folder exists, and both copies are gone. `comment.md` is kept in each `runs/<run>/out/`.
- The triage brief has no skill line, says its copy is at the base, reads `issue.md` first (the issue's body and comments, quoted as data), and has one Outputs line for `comment.md`: plain text, posted as one comment on the issue. No journal has a `finding.*` entry.
- `waiting.md` is empty: a finished policy and an unassigned issue wait for nobody.

---

### 11. story-base-moves-clean

After the PR opens, someone pushes `other.txt` to main. The merge is clean.

Steps: as story-happy up to `waiting ready-approved` · `world: push-base other.txt "x"` · tick · `owner: status issue-1`

```
$ world: push-base other.txt

$ flaiwheel tick
issue-1:30 world observed base main C1
issue-1:31 runtime action.requested update-branch issue-1/up-to-date/2
issue-1:32 runtime action.finished update-branch issue-1/up-to-date/2 ok · merged C1, branch at T2
issue-1:33 world observed branch story/issue-1 · D1 T2
issue-1:34 runtime evidence tests ok · tree T2
issue-1:35 runtime action.requested open-pr issue-1/pr/2
issue-1:36 runtime action.finished open-pr issue-1/pr/2 ok · PR #1 already at T2

$ flaiwheel status issue-1
…
  code            ✓ coder issue-1-r2 · D1 T2 (branch updated)
  tests           ✓ tests at T2
  review          ✓ reviewer issue-1-r3 · D1 · 0 open findings
  description     ✓ writer issue-1-r4 · text H2
  pr              ✓ PR #1 (draft) at T2
  up-to-date      ✓ contains main C1
  comments        ✓ 0 open
  ready-approved  ⏸ waiting for you · diff D1 -> flaiwheel approve issue-1 ready-approved
…
```

Ids are numbered by first appearance in the output (SPEC §15): the pushed base commit is C1 and the merged tree T2, since the coder's commit and the base commit's tree are never printed. `open-pr` is taken again because the branch head moved to the merge commit (its `redo-when:` has `$branch`); `update-branch` already pushed it, so the lookup finds the remote at that commit (`already at`) and the PR's body as it would set it. The PR body holds: its `redo-when:` is `$change`, and a clean merge keeps the diff.

Assertions: no agent ran after the base moved (not the PR body's writer either); `ready-approved` was not asked again (still the one `waiting` at D1); tests ran at T1 and T2.

---

### 12. story-base-moves-conflict

Someone pushes an `ok.txt` with `ko` to main. The merge conflicts. The coder's rework merges `origin/main` in the worktree, resolves `ok.txt` back to `ok` and commits the merge. That undoes the base's change, so the merge commit's tree is T1 again (trees are content-addressed), while its diff from the new merge-base is a new D2 (`ko` → `ok`) and its head is a new commit.

Steps: as story-happy up to `waiting ready-approved` · `world: push-base ok.txt "ko"` · tick ×4 · `owner: status issue-1`

```
$ flaiwheel tick
issue-1:30 world observed base main C1
issue-1:31 runtime action.requested update-branch issue-1/up-to-date/2
issue-1:32 runtime action.finished update-branch issue-1/up-to-date/2 failed · merge conflict: ok.txt
issue-1:33 runtime run.planned issue-1-r5 code from up-to-date: failed (merge conflict: ok.txt), rework 1 of 2
issue-1:34 runtime run.started issue-1-r5 code by coder (scripted, worktree at T1)
  | $ git merge -q origin/main
  |   Auto-merging ok.txt
  |   CONFLICT (add/add): Merge conflict in ok.txt
  |   Automatic merge failed; fix conflicts and then commit the result.
  |   [exit 1]
  | write ok.txt (3 bytes)
  | commit "merge main"
  | …
issue-1:35 agent:issue-1-r5 run.ended ok
issue-1:36 world observed branch story/issue-1 · D2 T1
issue-1:37 runtime evidence code ok · D2 T1 (issue-1-r5)
issue-1:38 runtime run.planned issue-1-r6 review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:39 runtime run.started issue-1-r6 review by reviewer (scripted, copy at T1)
  | …
issue-1:40 agent:issue-1-r6 run.ended ok
issue-1:41 runtime evidence review ok · diff D2, 0 open findings (issue-1-r6)
issue-1:42 runtime run.planned issue-1-r7 description: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:43 runtime run.started issue-1-r7 description by writer (scripted, copy at T1)
  | …
issue-1:44 agent:issue-1-r7 run.ended ok
issue-1:45 runtime evidence description ok · text H3 (issue-1-r7)
issue-1:46 runtime action.requested open-pr issue-1/pr/2
issue-1:47 runtime action.finished open-pr issue-1/pr/2 ok · pushed T1 to PR #1
issue-1:48 runtime action.requested update-branch issue-1/up-to-date/3
issue-1:49 runtime action.finished update-branch issue-1/up-to-date/3 ok · already contains C1
issue-1:50 runtime waiting ready-approved for owner · diff D2

$ flaiwheel tick
nothing to do
```

The coder's rework starts in the tick that plans it (SPEC §12); the review, planned in the settle after that launch, starts on the next tick, and the PR body's writer on the one after (`description`'s `redo-when:` is `$change`, now D2). The review's and the writer's copies are taken at the merge commit, whose tree is T1. The tests don't run again: their evidence at T1 (issue-1:12) is at the current version (a check is redone on `$files`, the tree). `pr` does go stale: its `redo-when:` has `$branch`, the code's head commit (SPEC §5), and the head is now the merge commit, so once the review holds at D2 it pushes the merge commit (`pushed T1 to PR #1`: the receipt names the pushed commit's tree). Then `update-branch` finds the branch containing C1 and the remote at the local head.

Assertions: `ready-approved` is asked again at D2, and the earlier wait at D1 is no longer in `waiting.md`; one PR; one `evidence tests` entry; the remote's `story/issue-1` is at the merge commit, which contains C1.

---

### 13. story-comments

A person comments on the PR before approving.

Steps: as story-happy up to `waiting ready-approved` · `world: comment 1 "please also check for a trailing newline"` · tick ×4 · `world: resolve 1 c1` · tick

```
$ flaiwheel tick
issue-1:30 world observed pr-comments #1 · 1 open (c1)
issue-1:31 runtime run.planned issue-1-r5 code from comments: failed (1 open: c1), rework 1 of 2
issue-1:32 runtime run.started issue-1-r5 code by coder (scripted, worktree at T1)
  | …
issue-1:33 agent:issue-1-r5 run.ended ok
issue-1:34 world observed branch story/issue-1 · D2 T2
issue-1:35 runtime evidence code ok · D2 T2 (issue-1-r5)
issue-1:36 runtime evidence tests ok · tree T2
issue-1:37 runtime run.planned issue-1-r6 review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:38 runtime run.started issue-1-r6 review by reviewer (scripted, copy at T2)
  | …
issue-1:39 agent:issue-1-r6 run.ended ok
issue-1:40 runtime evidence review ok · diff D2, 0 open findings (issue-1-r6)
issue-1:41 runtime run.planned issue-1-r7 description: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:42 runtime run.started issue-1-r7 description by writer (scripted, copy at T2)
  | …
issue-1:43 agent:issue-1-r7 run.ended ok
issue-1:44 runtime evidence description ok · text H3 (issue-1-r7)
issue-1:45 runtime action.requested open-pr issue-1/pr/2
issue-1:46 runtime action.finished open-pr issue-1/pr/2 ok · pushed T2 to PR #1
issue-1:47 runtime action.requested update-branch issue-1/up-to-date/2
issue-1:48 runtime action.finished update-branch issue-1/up-to-date/2 ok · already contains C0
issue-1:49 runtime waiting comments for world · c1 open
issue-1:50 runtime waiting ready-approved for owner · diff D2

$ flaiwheel tick
nothing to do

$ world: resolve comment c1 on PR 1

$ flaiwheel tick
issue-1:51 world observed pr-comments #1 · 0 open
```

The coder's rework starts in the tick that plans it (SPEC §12); the review, planned in the settle after that launch, starts on the next tick, and the PR body's writer on the one after. The second push sets the rewritten `pr.md` (`runs/issue-1-r7/out/pr.md`) as the open PR's body.

Assertions: exactly one coder rework for c1, though the comment stayed open for two more ticks after it (one rework per failure); the rework brief quotes the comment as data under Rework, and its `inputs/rework.md` holds the comment in full; the reviewer's brief (`issue-1-r6`) lists c1 under Rework as what `issue-1-r5`'s rework was for, and its `inputs/rework.md` quotes the comment too; the open PR's body is the rewritten `pr.md`; the last tick plans nothing.

---

### 14. story-spec-rejected

Steps: tick · `owner: reject issue-1 spec-approved --note "also handle an empty file"` · tick · `owner: approve issue-1 spec-approved` · tick

```
$ flaiwheel reject issue-1 spec-approved --note "also handle an empty file"
rejected spec-approved · spec H1 (issue-1:9)

$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 spec from spec-approved: rejected ("also handle an empty file"), rework not counted
issue-1:11 runtime run.started issue-1-r2 spec by writer (scripted, copy at T0)
issue-1:12 agent:issue-1-r2 run.ended ok
issue-1:13 runtime evidence spec ok · text H2 (issue-1-r2)
issue-1:14 runtime waiting spec-approved for owner · spec H2

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H2 (issue-1:15)

$ flaiwheel tick
issue-1:16 runtime run.planned issue-1-r3 code: due, never produced
…
```

`agents.json` for `spec`: run 2 writes a longer `spec.md` (it adds the empty-file case), so its hash is H2.

Assertions: status shows rework 0 of 2; the writer's brief carries the owner's note under Rework, and its `inputs/rework.md` holds the whole note; both specs are kept (`runs/issue-1-r1/out/spec.md`, `runs/issue-1-r2/out/spec.md`), and the coder's brief names the second, the one whose evidence is current.

---

### 15. home-policy-migrations

The home copies the built-in `story` with `flaiwheel policy copy`, then edits the copy: an approval asked on every story, written after `ready-approved`, and `ready` requiring it. The lines of `.flaiwheel/policies/story.yaml` that differ from the copy as written:
```yaml
  migration-approved: { ask: $owner, requires: [code], redo-when: $change, description: "the owner reads the story's database migrations, if any, before the PR is marked ready" }
  ready:              { act: $mark-ready, requires: [ready-approved, up-to-date, comments, migration-approved] }
```
The scripts are the shared ones: the coder commits only `ok.txt`, no migration.

Steps: `owner: policy copy story` · `owner: policy copy story` (exit 3) · `edit: .flaiwheel/policies/story.yaml` · `owner: policy explain story` · tick · `owner: approve issue-1 spec-approved` · tick ×3 · `owner: status issue-1` · `owner: approve issue-1 migration-approved` · `owner: approve issue-1 ready-approved` · tick

```
$ flaiwheel policy copy story
wrote .flaiwheel/policies/story.yaml (built-in story, flaiwheel …)

$ flaiwheel policy copy story
refused: .flaiwheel/policies/story.yaml exists
[exit 3]

$ flaiwheel policy explain story
story (13 goals) from .flaiwheel/policies/story.yaml, a copy of built-in story

 #  goal                does                            requires                                                  redo-when             notes
 1  spec                make spec.md by writer                                                                                          skills: flaiwheel-spec
 2  spec-approved       ask $owner                      spec                                                      spec
 3  code                make $code by coder             spec-approved                                             spec-approved         skills: flaiwheel-build
 4  tests               run tests                       code                                                      $files                if-fails code
 5  review              make $findings by reviewer      tests                                                     $change               if-fails code; skills: flaiwheel-review
 6  description         make pr.md by writer            review                                                    $change               skills: flaiwheel-pr
 7  pr                  act $open-pr                    description                                               description, $branch  if-fails code
 8  up-to-date          act $update-branch              pr                                                        $main, $files         if-fails code
 9  comments            wait-for $pr-comments-resolved  pr                                                                              if-fails code
10  ready-approved      ask $owner                      pr                                                        $change               people last: after tests, review, description
11  migration-approved  ask $owner                      code                                                      $change               people last: after tests, review, description
                        the owner reads the story's database migrations, if any, before the PR is marked ready
12  ready               act $mark-ready                 ready-approved, up-to-date, comments, migration-approved
13  merged              wait-for $pr-merged             ready                                                                           wait 3d

done: merged · limits: rework 2, time 60m, wait 3d
wakes: tracker issue, base main, branch story/<issue>, forge PR comments, forge PR merged

$ flaiwheel tick
issue-1:1 world observed issue #1 (labels flaiwheel, policy:story, assignee you)
issue-1:2 runtime issue.started story "Add ok file" (issue #1, 13 goals pinned)
…  as story-happy
issue-1:8 runtime waiting spec-approved for owner · spec H1

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H1 (issue-1:9)

$ flaiwheel tick
…  code issue-1-r2 as story-happy
issue-1:16 runtime run.planned issue-1-r3 review: due, never produced

$ flaiwheel tick
issue-1:17 runtime run.started issue-1-r3 review by reviewer (scripted, copy at T1)
…
issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)
issue-1:20 runtime run.planned issue-1-r4 description: due, never produced

$ flaiwheel tick
issue-1:21 runtime run.started issue-1-r4 description by writer (scripted, copy at T1)
…
issue-1:22 agent:issue-1-r4 run.ended ok
issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)
issue-1:24 runtime action.requested open-pr issue-1/pr/1
issue-1:25 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1
issue-1:26 runtime waiting migration-approved for owner · diff D1
issue-1:27 world observed pr-comments #1 · 0 open
issue-1:28 runtime action.requested update-branch issue-1/up-to-date/1
issue-1:29 runtime action.finished update-branch issue-1/up-to-date/1 ok · already contains C0
issue-1:30 runtime waiting ready-approved for owner · diff D1

$ flaiwheel status issue-1
story issue-1  "Add ok file"

  spec                ✓ writer issue-1-r1 · text H1
  spec-approved       ✓ owner · spec H1
  code                ✓ coder issue-1-r2 · D1 T1
  tests               ✓ tests at T1
  review              ✓ reviewer issue-1-r3 · D1 · 0 open findings
  description         ✓ writer issue-1-r4 · text H2
  pr                  ✓ PR #1 (draft) at T1
  up-to-date          ✓ contains main C0
  comments            ✓ 0 open
  ready-approved      ⏸ waiting for you · diff D1 -> flaiwheel approve issue-1 ready-approved
  migration-approved  ⏸ waiting for you · diff D1 -> flaiwheel approve issue-1 migration-approved
                      the owner reads the story's database migrations, if any, before the PR is marked ready
  ready               ○ requires ready-approved, migration-approved
  merged              ○ requires ready

$ flaiwheel approve issue-1 migration-approved
approved migration-approved · diff D1 (issue-1:31)

$ flaiwheel approve issue-1 ready-approved
approved ready-approved · diff D1 (issue-1:32)

$ flaiwheel tick
issue-1:33 runtime action.requested mark-ready issue-1/ready/1
issue-1:34 runtime action.finished mark-ready issue-1/ready/1 ok · PR #1 ready
issue-1:35 world observed pr-merged #1 · open
issue-1:36 runtime waiting merged for world · PR #1
```

`explain` prints one row per goal in graph order (SPEC §11). `does` names the verb and its value, an AI goal's executor as written in the graph (`by coder`, not what it resolves to). `requires` is as written. `redo-when` is the effective value: `tests` and `up-to-date` leave it out in the file and print their verb's one answer (`$files`; `$main, $files`), and a goal with none (`spec`, the waits, `ready`) prints nothing. The notes column holds the row's notes, separated by `; `: its `if-fails:` goal, people last, a wait's limit (a wait with no `if-fails:`), its skills (a goal that names none shows none). A goal's `description:` is the row under it, from the `does` column; in `status` it is the row under the goal, indented to the state column. `migration-approved` shares `$change` with `review` and `description` and, through `$files` (both are the code), with `tests`, so it waits for all three (people last).

Assertions:
- After the first command, `.flaiwheel/policies/story.yaml` is `# from flaiwheel <the package's version> built-in story sha256:<the first 12 hex digits of the sha256 of the built-in story file>` and a newline, then the built-in file byte for byte; the refused second copy left it unchanged. `flaiwheel policy check` after the edit exits 0 and prints no warning about it (its header's hash is the built-in's).
- `migration-approved` was asked on a story whose diff has no migration (only `ok.txt`): nothing in the policy depends on the paths.
- It was not asked before the review and the PR body held (no `waiting` for it before `issue-1:23`), though it requires only `code`; `ready-approved` waited for `pr` too. `waiting.md` lists both approvals after the fourth tick; `ready` is taken only once both are approved.

---

### 16. story-policy-pinned

Mid-flight, the runner adds `.flaiwheel/policies/story.yaml`, a copy of `story` with a second review before `pr`; the lines that differ, `second-review` written after `review`:
```yaml
  second-review:  { make: $findings, by: reviewer, requires: [tests], redo-when: $change, if-fails: code }
  pr:             { act: $open-pr, requires: [description, second-review], redo-when: [description, $branch], if-fails: code }
```
`agents.json` for `second-review`: run 1 writes `$FLAIWHEEL_OUT/findings.json` as `{"raised":[],"resolved":[]}` and ends ok.

Steps: as story-happy up to `waiting ready-approved` · `edit: .flaiwheel/policies/story.yaml` · tick · `owner: status issue-1` · `owner: policy migrate issue-1` · tick ×2

```
$ flaiwheel tick
nothing to do

$ flaiwheel status issue-1
story issue-1  "Add ok file"
  pinned graph differs from the current files (+ second-review, pr changed) -> flaiwheel policy migrate issue-1
…

$ flaiwheel policy migrate issue-1
migrated issue-1: + second-review, pr changed; evidence kept (issue-1:30)

$ flaiwheel tick
issue-1:31 runtime run.planned issue-1-r5 second-review: due, never produced
issue-1:32 runtime run.started issue-1-r5 second-review by reviewer (scripted, copy at T1)
issue-1:33 agent:issue-1-r5 run.ended ok
issue-1:34 runtime evidence second-review ok · diff D1, 0 open findings (issue-1-r5)

$ flaiwheel tick
nothing to do
```

Assertions: the tick after the edit changed nothing (the pin held); after the migration, no goal that held was made again (no second coder run, no tests rerun, no PR body rewritten, no new PR: `pr`'s new `requires:` only orders it); `ready-approved` is still the one wait at D1; the second review's brief has no skill hint (its goal names no `skills:`) and an Outputs line for `findings.json`.

---

### 17. story-merge-wait-limit

The PR is marked ready, and nobody merges it.

Steps: as story-happy up to `waiting merged for world` · `advance: 4d` · tick · `owner: approve issue-1 escalation` · tick · `world: merge 1` · tick

```
$ flaiwheel tick       (4 days later)
issue-1:35 runtime escalated merged waited 3d for the world (PR #1 not merged)
issue-1:36 runtime waiting escalation for owner

$ flaiwheel approve issue-1 escalation
approved escalation (issue-1:37)

$ flaiwheel tick
nothing to do

$ world: merge PR 1

$ flaiwheel tick
issue-1:38 world observed issue #1 (left the list)
issue-1:39 world observed pr-merged #1 · merged
issue-1:40 runtime issue.closed merged
```

Assertions: the approved escalation restarts the wait clock (another `advance: 2d` and tick would not escalate again); `waiting.md` lists the world wait for PR #1 under `# Waiting on the world`.

---

### 18. story-base-moves-after-ready

The PR is marked ready, then someone pushes `other.txt` to main. The merge is clean (ruling R20).

Steps: as story-happy up to `waiting merged for world` · `world: push-base other.txt "x"` · tick · `owner: status issue-1`

```
$ world: push-base other.txt

$ flaiwheel tick
issue-1:35 world observed base main C1
issue-1:36 runtime action.requested mark-ready issue-1/ready/undo-1
issue-1:37 runtime action.finished mark-ready issue-1/ready/undo-1 ok · PR #1 back to draft
issue-1:38 runtime action.requested update-branch issue-1/up-to-date/2
issue-1:39 runtime action.finished update-branch issue-1/up-to-date/2 ok · merged C1, branch at T2
issue-1:40 world observed branch story/issue-1 · D1 T2
issue-1:41 runtime evidence tests ok · tree T2
issue-1:42 runtime action.requested open-pr issue-1/pr/2
issue-1:43 runtime action.finished open-pr issue-1/pr/2 ok · PR #1 already at T2
issue-1:44 runtime action.requested mark-ready issue-1/ready/2
issue-1:45 runtime action.finished mark-ready issue-1/ready/2 ok · PR #1 ready
issue-1:46 runtime waiting merged for world · PR #1

$ flaiwheel status issue-1
…
  code            ✓ coder issue-1-r2 · D1 T2 (branch updated)
  tests           ✓ tests at T2
  review          ✓ reviewer issue-1-r3 · D1 · 0 open findings
  description     ✓ writer issue-1-r4 · text H2
  pr              ✓ PR #1 at T2
  up-to-date      ✓ contains main C1
  comments        ✓ 0 open
  ready-approved  ✓ owner · diff D1
  ready           ✓ PR #1 ready
  merged          ⏸ waiting for the world · PR #1
```

`up-to-date` went stale when the base moved, so the undo goes first, alone in its step: the PR is a draft while flaiwheel merges the base in and the tests run at T2. `ready` has no evidence after the undo; once the goals it requires hold again it is taken anew (`ready/2`). `ready-approved` still holds: it is recorded at the diff, and a clean merge keeps the diff. `merged`'s wait before the undo closed with it, so it is asked anew.

Assertions: no agent ran after the base moved; `ready-approved` was not asked again (one `waiting` for it, at D1); the PR went ready, draft, ready (`action.finished` for `ready`: `ready/1`, `undo-1`, `ready/2`); tests ran at T1 and T2.

---

### 19. story-ci

The home waits for CI before the PR goes ready (ruling C7 in [ci-wait.md](wiki/decisions/ci-wait.md)): it copies the built-in `story` with `flaiwheel policy copy`, then adds the wait and makes `ready` require it. The lines of `.flaiwheel/policies/story.yaml` that differ from the copy as written:
```yaml
  ci:             { wait-for: $pr-ci-passed, requires: [pr], if-fails: code }
  ready:          { act: $mark-ready, requires: [ready-approved, up-to-date, comments, ci] }
```
`ci` is written after `comments`. CI here is the local forge's: `world: ci 1 e2e failed` records one result, named `e2e`, at PR #1's current head (SPEC §11); it has no URL and no log. The coder's reworks write `e2e.txt` only when their brief names `CI e2e failed`; `review` and `description` have three scripts each, the shared ones, the second `pr.md` different (H3).

Steps: `owner: policy copy story` · `edit: .flaiwheel/policies/story.yaml` · as story-happy up to `waiting ci for world` · `world: ci 1 e2e failed` · tick ×3 · `owner: status issue-1` · `owner: approve issue-1 ready-approved` · `world: ci 1 e2e passed` · tick · `world: ci 1 e2e failed` · tick

```
$ flaiwheel policy copy story
wrote .flaiwheel/policies/story.yaml (built-in story, flaiwheel …)

…  as story-happy up to the PR body, with 13 goals pinned

$ flaiwheel tick
issue-1:21 runtime run.started issue-1-r4 description by writer (scripted, copy at T1)
  | …
issue-1:22 agent:issue-1-r4 run.ended ok
issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)
issue-1:24 runtime action.requested open-pr issue-1/pr/1
issue-1:25 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1
issue-1:26 world observed pr-comments #1 · 0 open
issue-1:27 world observed pr-ci #1 · no CI yet at C1
issue-1:28 runtime action.requested update-branch issue-1/up-to-date/1
issue-1:29 runtime action.finished update-branch issue-1/up-to-date/1 ok · already contains C0
issue-1:30 runtime waiting ci for world · no CI yet at C1
issue-1:31 runtime waiting ready-approved for owner · diff D1

$ world: ci 1 e2e failed

$ flaiwheel tick
issue-1:32 world observed pr-ci #1 · e2e failed at C1
issue-1:33 runtime run.planned issue-1-r5 code from ci: failed (PR #1 at C1: e2e failed), rework 1 of 2
issue-1:34 runtime run.started issue-1-r5 code by coder (scripted, worktree at T1)
  | $ grep -q 'CI e2e failed' "$FLAIWHEEL_BRIEF" && printf '%s\n' 'e2e fixed' > e2e.txt
  | commit "fix e2e"
  | $ flaiwheel end ok
  |   ended ok (issue-1:35)
  | [agent issue-1-r5 exited 0]
issue-1:35 agent:issue-1-r5 run.ended ok
issue-1:36 world observed branch story/issue-1 · D2 T2
issue-1:37 runtime evidence code ok · D2 T2 (issue-1-r5)
issue-1:38 runtime evidence tests ok · tree T2
issue-1:39 runtime run.planned issue-1-r6 review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:40 runtime run.started issue-1-r6 review by reviewer (scripted, copy at T2)
  | …
issue-1:41 agent:issue-1-r6 run.ended ok
issue-1:42 runtime evidence review ok · diff D2, 0 open findings (issue-1-r6)
issue-1:43 runtime run.planned issue-1-r7 description: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:44 runtime run.started issue-1-r7 description by writer (scripted, copy at T2)
  | …
issue-1:45 agent:issue-1-r7 run.ended ok
issue-1:46 runtime evidence description ok · text H3 (issue-1-r7)
issue-1:47 runtime action.requested open-pr issue-1/pr/2
issue-1:48 runtime action.finished open-pr issue-1/pr/2 ok · pushed T2 to PR #1
issue-1:49 world observed pr-ci #1 · no CI yet at C2
issue-1:50 runtime action.requested update-branch issue-1/up-to-date/2
issue-1:51 runtime action.finished update-branch issue-1/up-to-date/2 ok · already contains C0
issue-1:52 runtime waiting ci for world · no CI yet at C2
issue-1:53 runtime waiting ready-approved for owner · diff D2

$ flaiwheel status issue-1
story issue-1  "Add ok file"  rework 1 of 2

  spec            ✓ writer issue-1-r1 · text H1
  spec-approved   ✓ owner · spec H1
  code            ✓ coder issue-1-r5 · D2 T2 · rework 1 of 2
  tests           ✓ tests at T2
  review          ✓ reviewer issue-1-r6 · D2 · 0 open findings
  description     ✓ writer issue-1-r7 · text H3
  pr              ✓ PR #1 (draft) at T2
  up-to-date      ✓ contains main C0
  comments        ✓ 0 open
  ci              ⏸ waiting for the world · no CI yet at C2
  ready-approved  ⏸ waiting for you · diff D2 -> flaiwheel approve issue-1 ready-approved
  ready           ○ requires ready-approved, ci
  merged          ○ requires ready

$ flaiwheel approve issue-1 ready-approved
approved ready-approved · diff D2 (issue-1:54)

$ world: ci 1 e2e passed

$ flaiwheel tick
issue-1:55 world observed pr-ci #1 · 1 passed at C2
issue-1:56 runtime action.requested mark-ready issue-1/ready/1
issue-1:57 runtime action.finished mark-ready issue-1/ready/1 ok · PR #1 ready
issue-1:58 world observed pr-merged #1 · open
issue-1:59 runtime waiting merged for world · PR #1

$ world: ci 1 e2e failed

$ flaiwheel tick
issue-1:60 world observed pr-ci #1 · e2e failed at C2
issue-1:61 runtime action.requested mark-ready issue-1/ready/undo-1
issue-1:62 runtime action.finished mark-ready issue-1/ready/undo-1 ok · PR #1 back to draft
issue-1:63 runtime run.planned issue-1-r8 code from ci: failed (PR #1 at C2: e2e failed), rework 2 of 2
issue-1:64 runtime run.started issue-1-r8 code by coder (scripted, worktree at T2)
  | $ grep -q 'CI e2e failed' "$FLAIWHEEL_BRIEF" && printf '%s\n' 'e2e fixed again' > e2e.txt
  | commit "fix e2e again"
  | $ flaiwheel end ok
  |   ended ok (issue-1:65)
  | [agent issue-1-r8 exited 0]
issue-1:65 agent:issue-1-r8 run.ended ok
issue-1:66 world observed branch story/issue-1 · D3 T3
issue-1:67 runtime evidence code ok · D3 T3 (issue-1-r8)
issue-1:68 runtime evidence tests ok · tree T3
issue-1:69 runtime run.planned issue-1-r9 review: due, stale (code changed: D2 → D3)
```

Up to the PR body the lines are story-happy's, with `13 goals pinned`. The PR is opened as a draft and no CI has reported at its head C1, so `ci` is pending (C4) and waited for beside `ready-approved`. The failed `e2e` sends the code back through `ci`'s `if-fails:`; `ci` stays failed at C1 until the push, but is blocked while `pr` is stale, so it is read again only after the second push and plans no second rework (one rework per failure). The push leaves the new head C2 with no results: `ci` is pending again (C2, C8). `ready-approved` is asked again at D2 (its `redo-when` is `$change`). Once `e2e` passed at C2 and the owner approved, `ready` is taken. `e2e` failing at C2 under the ready PR fails a goal `ready` requires, so the undo goes first, alone in its step (R20), then the rework; it is the second, `rework 2 of 2`.

Assertions: three coder runs in all, both reworks planned `from ci` (runs spec, code, review, description, code, review, description, code); seven `run.planned` after the first failure's three ticks; the rework brief has `- CI e2e failed at C1 (details in rework.md)` under Rework (no log was read, so it points at the details, not a log tail), and its `inputs/rework.md` a section `## CI e2e failed on PR #1 at <head>` saying no log was read and the forge gave no URL; the reviewer's brief (`issue-1-r6`) lists it under `This diff is issue-1-r5's rework for:`; after `ready` is taken `waiting.md` lists `merged · PR #1` and no `ci`; `ready-approved` was asked twice (D1, D2); `action.finished` for `ready` twice (`ready/1`, `undo-1`); `issue-1-r8`'s brief and `rework.md` name `CI e2e failed` at C2; one PR, open and a draft again.

---

## Readings taken

Where SPEC leaves a printed format or a test detail open, this file takes the simplest reading. Each needs the owner's check, and a bullet in NOTES.md once accepted. Formats SPEC states itself are in SPEC's own readings, not here.

- **The setup defines `coder`, `reviewer` and `writer`** as scripted executors of their own rather than one `default`. `run.started` would print the same names with only `default` (SPEC §3 records the `by:` name); defining them keeps the fixture free of fallback.
- **`worktree at <tree>`** is the branch head's tree at launch (T0 before the first commit).
- **The state prints as `<tmp>/state`** (the runner sets `FLAIWHEEL_STATE`); a check's log is `<tmp>/state/logs/<run>-<check>-<n>.log`.
- **`explain`** (its columns are SPEC §11's): `make <what>` names `$code`, `$findings` or the files, comma-separated; `redo-when` is empty for a goal never stale. Every goal of a policy comes from its one file, so there is no `source` column: the header line names the file, and a copy names its built-in (`a copy of built-in story`); a built-in's header reads `story (12 goals), built-in`.
- **An approval's refusal names a blocked goal's `requires`** as `status` and `why` do (SPEC §11): `refused: ready-approved is not waiting (blocked: requires pr)`.
- **`status`'s goal column** is as wide as the longest goal name of the graph plus two spaces (16 for the built-in `story`, 20 with `migration-approved`).
- **`migrate`'s summary** names added goals with `+` and changed ones with `<goal> changed`.
- **A file in `$FLAIWHEEL_OUT` that the goal doesn't name** is ignored silently: `end ok` prints nothing about it and the file stays in `runs/<run>/out/`.
- **The `comment` action's receipt prints `ok · 1 comment`**, and a closed triage issue's reason is the goal `comment`, as every `done` goal's name is.
- **A CI value in a line** (`pr-ci`, scenario 19) reads as its wait describes it: `observed pr-ci #<n> · <what> at <head>`, and `<what> at <head>` in `waiting` and `status`, `<what>` being the failed runs' names (`e2e failed`), else `no CI yet`, else the pending ones' names (`e2e pending`), else how many passed (`1 passed`).

---

### 20. triage-then-story

Issue #1 "Add ok file" is labelled `flaiwheel` and `policy:triage`. `agents.json` for `answer`: run 1 writes `$FLAIWHEEL_OUT/comment.md` as `A small change: add ok.txt.` and a newline (28 bytes) and ends ok; every other goal as story-happy.

Steps: tick · tick · `owner: status issue-1` · `issue: #1 labels flaiwheel, policy:story` · tick · then as story-happy from its first `approve`

```
$ flaiwheel tick
issue-1:1 world observed issue #1 (labels flaiwheel, policy:triage, assignee you)
issue-1:2 runtime issue.started triage "Add ok file" (issue #1, 2 goals pinned)
issue-1:3 runtime run.planned issue-1-r1 answer: due, never produced
issue-1:4 runtime run.started issue-1-r1 answer by writer (scripted, copy at T0)
…
issue-1:5 agent:issue-1-r1 run.ended ok
issue-1:6 runtime evidence answer ok · text H1 (issue-1-r1)
issue-1:7 runtime action.requested comment issue-1/comment/1
issue-1:8 runtime action.finished comment issue-1/comment/1 ok · 1 comment

$ flaiwheel tick
nothing to do

$ flaiwheel status issue-1
triage issue-1  "Add ok file"  finished comment · idle

  answer   ✓ writer issue-1-r1 · text H1
  comment  ✓ 1 comment

$ issue: #1 labels flaiwheel, policy:story

$ flaiwheel tick
issue-1:9 world observed issue #1 (labels flaiwheel, policy:story, assignee you)
issue-1:10 runtime policy.swapped triage to story (12 goals pinned)
issue-1:11 world observed base main C0
issue-1:12 runtime run.planned issue-1-r2 spec: due, never produced
issue-1:13 runtime run.started issue-1-r2 spec by writer (scripted, copy at T0)
…
issue-1:15 runtime evidence spec ok · text H2 (issue-1-r2)
issue-1:16 runtime waiting spec-approved for owner · spec H2
…  as story-happy from `approve issue-1 spec-approved`, every seq 8 higher and every run one higher (text hashes one higher: triage's answer is H1)
issue-1:43 world observed issue #1 (left the list)
issue-1:44 world observed pr-merged #1 · merged
issue-1:45 runtime issue.closed merged
```

Assertions: one journal for issue #1, with one `issue.started` (triage) and one `policy.swapped` (triage to story), and one `issue.closed`; the spec writer's `inputs/issue.md` has the triage answer among the issue's comments, quoted as data, so story starts from it; issue #1 got one comment from flaiwheel in all; the branch, the worktree and the PR are made only after the swap.

---

### 21. story-paused

Steps: tick · `issue: #1 assignee none` · tick · `advance: 4d` · tick · `owner: status issue-1` · `issue: #1 assignee you` · tick · `advance: 2d` · tick · `owner: approve issue-1 spec-approved` · tick

```
…  as story-happy's first tick
issue-1:8 runtime waiting spec-approved for owner · spec H1

$ issue: #1 assignee none

$ flaiwheel tick
issue-1:9 world observed issue #1 (labels flaiwheel, policy:story, no assignee)

$ flaiwheel tick       (4 days later)
nothing to do

$ flaiwheel status issue-1
story issue-1  "Add ok file"  idle (not assigned to you)

  spec            ✓ writer issue-1-r1 · text H1
  spec-approved   ⏸ waiting for you · spec H1 -> flaiwheel approve issue-1 spec-approved
…

$ issue: #1 assignee you

$ flaiwheel tick
issue-1:10 world observed issue #1 (labels flaiwheel, policy:story, assignee you)

$ flaiwheel tick       (2 days later)
nothing to do

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H1 (issue-1:11)

$ flaiwheel tick
issue-1:12 runtime run.planned issue-1-r2 code: due, never produced
…
```

Assertions: no `escalated` entry in the journal: nothing escalates while the issue is idle, and its return at issue-1:10 starts the 3-day wait clock again; `waiting.md` doesn't list `spec-approved` while the issue is idle and lists it again after issue-1:10; no run is planned between issue-1:9 and issue-1:10.

---

### 22. story-swapped-to-hotfix

As story-rework-limit-escalation (scenario 4: a home copy of `story` with `rework: 1`; the second review leaves F1 open). `agents.json` adds a third `code` script, as the second but writing `NEWLINE.md` as `ok.txt must end with a newline, and does.` and a newline and committing "fix F1 again" (the same text would commit nothing), and a third `review` script, whose `findings.json` resolves F1.

Steps: as story-rework-limit-escalation up to `waiting escalation for owner` · `issue: #1 labels flaiwheel, policy:hotfix` · tick ×2 · `owner: status issue-1`

```
…  as story-rework-limit-escalation, up to
issue-1:31 runtime escalated rework limit 1 reached: review failed (F1 open)
issue-1:32 runtime waiting escalation for owner

$ issue: #1 labels flaiwheel, policy:hotfix

$ flaiwheel tick
issue-1:33 world observed issue #1 (labels flaiwheel, policy:hotfix, assignee you)
issue-1:34 runtime policy.swapped story to hotfix (10 goals pinned) · answers the escalation
issue-1:35 runtime run.planned issue-1-r6 code from review: failed (F1 open), rework 1 of 1
issue-1:36 runtime run.started issue-1-r6 code by coder (scripted, worktree at T2)
…
issue-1:41 runtime run.planned issue-1-r7 review: due, stale (code changed: D2 → D3)

$ flaiwheel tick
issue-1:42 runtime run.started issue-1-r7 review by reviewer (scripted, copy at T3)
…
issue-1:45 runtime evidence review ok · diff D3, 0 open findings (issue-1-r7)
issue-1:46 runtime run.planned issue-1-r8 description: due, never produced

$ flaiwheel status issue-1
hotfix issue-1  "Add ok file"  rework 1 of 1

  code            ✓ coder issue-1-r6 · D3 T3 · rework 1 of 1
  tests           ✓ tests at T3
  review          ✓ reviewer issue-1-r7 · D3 · 0 open findings
  description     ▶ writer issue-1-r8 planned: due, never produced
  pr              ○ requires description
  up-to-date      ○ requires pr
  comments        ○ requires pr
  ready-approved  ○ requires pr
  ready           ○ requires ready-approved, up-to-date, comments
  merged          ○ requires ready
```

Assertions: the swap writes no `decided` entry for the escalation, and `status` no longer shows it; `spec` and `spec-approved` are not in hotfix's graph and nothing about them is redone or asked; `tests` and `review` keep their evidence by goal name until the new code makes it stale (review is planned `stale`, not `never produced`); the rework count starts again at the swap (`rework 1 of 1`, not a second escalation).

---

### 23. policy-label-mistakes

Issues, all assigned to `you`: #1 "Two", labelled `flaiwheel`, `policy:story` and `policy:hotfix`; #2 "Typo", labelled `flaiwheel` and `policy:stroy`; #3 "None", labelled `flaiwheel` only.

Steps: tick · `owner: status` · `issue: #1 labels flaiwheel, policy:hotfix` · tick

```
$ flaiwheel tick
issue-1:1 world observed issue #1 (labels flaiwheel, policy:story, policy:hotfix, assignee you)
issue-2:1 world observed issue #2 (labels flaiwheel, policy:stroy, assignee you)
issue-3:1 world observed issue #3 (labels flaiwheel, assignee you)

$ flaiwheel status
issue-1  -  idle (two policy labels: policy:story, policy:hotfix)
issue-2  -  idle (policy:stroy: no such policy)
issue-3  -  idle (no policy label)

$ issue: #1 labels flaiwheel, policy:hotfix

$ flaiwheel tick
issue-1:2 world observed issue #1 (labels flaiwheel, policy:hotfix, assignee you)
issue-1:3 runtime issue.started hotfix "Two" (issue #1, 10 goals pinned)
…
```

Assertions: after the first tick, `waiting.md` lists issue-1 (`two policy labels: keep one`) and issue-2 (`policy:stroy is no policy: hotfix, story, triage`) under the owner's section, and not issue-3; after the second, only issue-2; no run is planned for issues #2 and #3.
