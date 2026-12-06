# flaiwheel v1: golden scenarios on paper

Status: draft, 2026-12-04; amended 2026-12-05 (skills, brief sections, handoff; D8: the brief as a map of input files; D10: skills named only, delivered as a per-run plugin); amended 2026-12-06 (pr-delivery's `description`: the PR body, written by `writer/pr`). Written before any interpreter code, from [SPEC.md](SPEC.md).

Each scenario is played only through the CLI. Once v1 runs, its `transcript.txt` must match what's written here, apart from what this file leaves out with `…`. Where it doesn't, the spec or this file is wrong, and a person decides which.

## How to read this

**Setup shared by every scenario** unless it says otherwise: a fresh repo with a bare remote. `test.sh` is `grep -qx ok ok.txt`. `.flaiwheel/repo.yaml` has `owner: you` and `checks: { tests: sh test.sh }`, and `crew.yaml` staffs every capability with `scripted`. Issue #1 is "Add ok file", labelled `flaiwheel` and assigned to `you`. The base `main` is at commit C0, tree T0. No `by:` goal has `with:`, so every run uses its capability's default skill (`flaiwheel-spec`, `flaiwheel-build`, `flaiwheel-review`, `flaiwheel-decide`; `writer/pr`, pr-delivery's `description`, follows `flaiwheel-pr`), named in the brief only as `Use the flaiwheel:<name> skill.` (no path, no description, no `Done when` echo) and written into the run's plugin folder `runs/<run>/plugin/` (scripted mode `named`: nothing loads it, SPEC §10.6); `explain` shows no skills. Nothing in a transcript shows a brief's text (`$ flaiwheel brief` is followed by `…`); what a brief and a run's input files (`runs/<run>/inputs/`, SPEC §10.2) must say is asserted as facts. In every scenario every brief is at most 4096 bytes and has its Rules and How to end whole. Where a scenario reaches `description`, the scripted `writer/pr` writes `pr.md` (`## Summary` and a line) and ends ok; its output is left out after scenario 1.

**Steps:**

| Step | Means |
|---|---|
| `tick` (×n) | `flaiwheel tick` |
| `owner: …` | an owner command, e.g. `approve issue-1 spec-approved` |
| `world: …` | `flaiwheel world merge 1`, `comment 1 "…"`, `resolve 1 c1`, `push-base <file> <content>` |
| `edit: <path>` | the runner changes a file in the repo's checkout |
| `advance: 4d` | the runner moves `FLAIWHEEL_NOW` forward |
| `fault: <door>.after_effect` | the next tick dies right after that door's effect (exit 137) |

**Lines:** `<subject>:<seq> <author> <kind> <summary>`. A scripted agent's output sits between them, indented with `|`; most of it is left out here. Ids are normalised by kind: trees `T1`, diffs `D1`, text hashes `H1`, commits `C1`.

**Facts:** each scenario also asserts a few facts directly, so a wrong golden can't hide a broken behaviour.

## Scenarios

| # | Scenario | Shows | From the prototype |
|---|---|---|---|
| 1 | `story-happy` | issue to merged PR | `story-happy` |
| 2 | `story-agent-asks-why` | an agent asks what a door waits for; nothing is written | replaces `story-early-publish-refused` |
| 3 | `story-review-rework` | blocking finding, rework, a judge resolves it | `story-review-rework` |
| 4 | `story-rework-limit-escalation` | limit reached, owner rejects, abandoned | same |
| 5 | `story-crash-recovery` | crash and retry; a tick dies after the push; one PR | same |
| 6 | `story-wall-refused` | wall hit, rework, clean PR | same |
| 7 | `story-agent-cannot-forge` | authority refusals write nothing | same |
| 8 | `story-time-stop` | run killed at the time limit, escalation approved | same |
| 9 | `story-uncommitted-files` | an agent's check ignores uncommitted files | replaces `story-dirty-worktree-check` |
| 10 | `triage-batch` | two triage subjects; a non-matching issue ignored | same |
| 11 | `story-base-moves-clean` | base moves: tests rerun, review and approval hold | new |
| 12 | `story-base-moves-conflict` | conflict: builder resolves, review and approval go round again | new |
| 13 | `story-comments` | a person's PR comment: one rework, then wait for them | new |
| 14 | `story-spec-rejected` | rejection reworks the writer, not counted | new |
| 15 | `overlay-migrations` | an overlay adds an approval; people last; `explain` | new |
| 16 | `story-policy-pinned` | a file edited mid-flight; `migrate` | new |
| 17 | `story-merge-wait-limit` | the forge never merges: wait limit escalates | new |

The prototype's `fanout-*` goldens are dropped with fan-out.

---

### 1. story-happy

Steps: tick · tick · `owner: approve issue-1 spec-approved` · tick · tick · tick · `owner: status issue-1` · `owner: approve issue-1 ready-approved` · tick · `world: merge 1` · tick · tick

```
$ flaiwheel tick
issue-1:1 world observed issue #1 (labels flaiwheel, assignee you)
issue-1:2 runtime subject.started story "Add ok file" (issue #1, 12 goals pinned)
issue-1:3 world observed base main C0
issue-1:4 runtime run.planned issue-1-r1 writer for spec: due, never produced
issue-1:5 runtime run.started issue-1-r1 writer (scripted, subject folder)
  | write spec.md (69 bytes)
  | $ flaiwheel end ok
  |   ended ok (issue-1:6)
  |   news: none
  | [agent issue-1-r1 exited 0]
issue-1:6 agent:issue-1-r1 run.ended ok
issue-1:7 runtime evidence spec ok · text H1 (issue-1-r1)
issue-1:8 runtime waiting spec-approved for owner · spec H1

$ flaiwheel tick
nothing to do

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H1 (issue-1:9)

$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 builder for code: due, never produced
issue-1:11 runtime run.started issue-1-r2 builder (scripted, worktree at T0)
  | $ flaiwheel brief
  |   …
  | write ok.txt (3 bytes)
  | commit "add ok.txt"
  | $ flaiwheel check tests
  |   tests passed at T1 (log: <tmp>/home/logs/issue-1-r2-tests-1.log)
  |   news: 1 new since seq 11 (evidence)
  | $ flaiwheel end ok
  |   ended ok (issue-1:13)
  |   news: none
  | [agent issue-1-r2 exited 0]
issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)
issue-1:13 agent:issue-1-r2 run.ended ok
issue-1:14 world observed branch story/issue-1 · D1 T1
issue-1:15 runtime evidence code ok · D1 T1 (issue-1-r2)
issue-1:16 runtime run.planned issue-1-r3 judge for review: due, never produced

$ flaiwheel tick
issue-1:17 runtime run.started issue-1-r3 judge (scripted, snapshot at T1)
  | $ flaiwheel end ok
  |   ended ok (issue-1:18)
  |   news: none
  | [agent issue-1-r3 exited 0]
issue-1:18 agent:issue-1-r3 run.ended ok
issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)
issue-1:20 runtime run.planned issue-1-r4 writer/pr for description: due, never produced

$ flaiwheel tick
issue-1:21 runtime run.started issue-1-r4 writer/pr (scripted, subject folder)
  | write pr.md (44 bytes)
  | $ flaiwheel end ok
  |   ended ok (issue-1:22)
  |   news: none
  | [agent issue-1-r4 exited 0]
issue-1:22 agent:issue-1-r4 run.ended ok
issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)
issue-1:24 runtime door.requested open-pr issue-1/pr/1
issue-1:25 runtime door.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1
issue-1:26 world observed pr-comments #1 · 0 open
issue-1:27 runtime door.requested update-branch issue-1/up-to-date/1
issue-1:28 runtime door.finished update-branch issue-1/up-to-date/1 ok · already contains C0
issue-1:29 runtime waiting ready-approved for owner · diff D1

$ flaiwheel status issue-1
story issue-1  "Add ok file"  overlays: none

  spec            ✓ writer issue-1-r1 · text H1
  spec-approved   ✓ owner · spec H1
  code            ✓ builder issue-1-r2 · D1 T1
  tests           ✓ tests at T1
  review          ✓ judge issue-1-r3 · D1 · 0 open findings
  description     ✓ writer issue-1-r4 · text H2
  pr              ✓ PR #1 (draft) at T1
  up-to-date      ✓ contains main C0
  comments        ✓ 0 open
  ready-approved  ⏸ waiting for you · diff D1 -> flaiwheel approve issue-1 ready-approved
  ready           ○ needs ready-approved
  merged          ○ needs ready

$ flaiwheel approve issue-1 ready-approved
approved ready-approved · diff D1 (issue-1:30)

$ flaiwheel tick
issue-1:31 runtime door.requested mark-ready issue-1/ready/1
issue-1:32 runtime door.finished mark-ready issue-1/ready/1 ok · PR #1 ready
issue-1:33 world observed pr-merged #1 · open
issue-1:34 runtime waiting merged for world · PR #1

$ world: merge PR 1

$ flaiwheel tick
issue-1:35 world observed pr-merged #1 · merged
issue-1:36 runtime subject.closed merged

$ flaiwheel tick
nothing to do
```

Facts: one forge PR, merged, whose body is `pr.md` then flaiwheel's footer (`---`, `Closes #1.`, a line naming the subject); `waiting.md` named `ready-approved` after tick 5 and is empty at the end; four agent runs (writer, builder, judge, the PR body's writer `writer/pr`, nothing else). The builder's brief says `Use the flaiwheel:flaiwheel-build skill.` and nothing else about it: no `SKILL.md` path, no `Done when` line, no `## Skill` section and no line of the skill's procedure; its plugin folder `runs/issue-1-r2/plugin/` holds `.claude-plugin/plugin.json` naming `flaiwheel` and `skills/flaiwheel-build/SKILL.md`; its worktree has no `.claude/skills/flaiwheel-build/`, and the PR's diff has only `ok.txt`. The judge's `inputs/history.md` has a line for `issue-1-r1` and `issue-1-r2`, and its brief names `history.md` but carries no History section; its `inputs/diff.patch` is the diff D1. The PR body's writer's brief says `Use the flaiwheel:flaiwheel-pr skill.`, that it may change `subjects/issue-1/pr.md` only, that the repo is read-only at the diff's head, and reads `diff.patch` first; its `inputs/diff.patch` is the diff D1 too.

---

### 2. story-agent-asks-why

The builder asks about `pr` before checking anything.

Steps: tick · `owner: approve issue-1 spec-approved` · tick · tick · tick

```
issue-1:11 runtime run.started issue-1-r2 builder (scripted, worktree at T0)
  | commit "add ok.txt"
  | $ flaiwheel why pr
  |   pr: blocked
  |     needs review: blocked
  |       needs tests: blocked
  |         on code: producing (your run, issue-1-r2)
  |     on description: blocked
  |   pr is a door: flaiwheel opens it once these hold. Your part: commit, then `flaiwheel check tests`, then `flaiwheel end ok`.
  |   news: none
  | $ flaiwheel check tests
  |   tests passed at T1 (…)
  | $ flaiwheel end ok
issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)
issue-1:13 agent:issue-1-r2 run.ended ok
…  then as story-happy from issue-1:14
```

Facts: `why` exits 0 and appends nothing (the journal has no entry between `run.started` and the check's evidence); the PR opens only after the review and the PR body's writer.

---

### 3. story-review-rework

The judge raises a blocking finding; the builder fixes it; a second judge resolves it.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×6

```
issue-1:17 runtime run.started issue-1-r3 judge (scripted, snapshot at T1)
  | $ flaiwheel finding "ok.txt has no trailing newline check" --blocking
  |   raised F1 (blocking) at D1
issue-1:18 agent:issue-1-r3 finding.raised F1 blocking "ok.txt has no trailing newline check" at D1
issue-1:19 agent:issue-1-r3 run.ended ok
issue-1:20 runtime evidence review failed · diff D1, 1 open blocking finding: F1 (issue-1-r3)
issue-1:21 runtime run.planned issue-1-r4 builder for review: failed (F1 open), rework 1 of 2

$ flaiwheel tick
issue-1:22 runtime run.started issue-1-r4 builder (scripted, worktree at T1)
  | commit "fix F1"
  | $ flaiwheel check tests
  |   tests passed at T2 (…)
issue-1:23 runtime evidence tests ok · tree T2 (asked by issue-1-r4)
issue-1:24 agent:issue-1-r4 run.ended ok
issue-1:25 world observed branch story/issue-1 · D2 T2
issue-1:26 runtime evidence code ok · D2 T2 (issue-1-r4)
issue-1:27 runtime run.planned issue-1-r5 judge for review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:28 runtime run.started issue-1-r5 judge (scripted, snapshot at T2)
  | $ flaiwheel resolve F1
  |   resolved F1 at D2
issue-1:29 agent:issue-1-r5 finding.resolved F1 at D2
issue-1:30 agent:issue-1-r5 run.ended ok
issue-1:31 runtime evidence review ok · diff D2, 0 open findings (issue-1-r5)
issue-1:32 runtime run.planned issue-1-r6 writer/pr for description: due, never produced

$ flaiwheel tick
issue-1:33 runtime run.started issue-1-r6 writer/pr (scripted, subject folder)
issue-1:34 agent:issue-1-r6 run.ended ok
issue-1:35 runtime evidence description ok · text H2 (issue-1-r6)
issue-1:36 runtime door.requested open-pr issue-1/pr/1
issue-1:37 runtime door.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T2
…  comments, up-to-date, waiting ready-approved · diff D2
```

Facts: the brief of `issue-1-r4` names F1 and its title under Rework and puts `rework.md` first in its reading order; its `inputs/rework.md` and `inputs/findings.md` hold F1 with its whole title, and its `inputs/history.md` has lines for `issue-1-r1` to `issue-1-r3`; the brief of `issue-1-r5` lists F1 under Rework as what `issue-1-r4`'s rework was for; `issue-1-r4` can't run `flaiwheel resolve` (exit 3, "resolve is a judge command"); one PR; the PR body is written once, after the review holds (runs writer, builder, judge, builder, judge, writer/pr).

---

### 4. story-rework-limit-escalation

`team.yaml`: `overlays: [ { limits: { rework: 1 } } ]`. The second judge leaves F1 open.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×5 · `owner: status issue-1` · `owner: reject issue-1 escalation --note "not worth it"` · tick ×2

```
…  as story-review-rework up to the second judge, which ends without resolving F1
issue-1:29 agent:issue-1-r5 run.ended ok
issue-1:30 runtime evidence review failed · diff D2, 1 open blocking finding: F1 (issue-1-r5)
issue-1:31 runtime escalated rework limit 1 reached: review failed (F1 open)
issue-1:32 runtime waiting escalation for owner

$ flaiwheel tick
nothing to do

$ flaiwheel status issue-1
…
  review          ✗ judge issue-1-r5 · D2 · F1 open (blocking) · rework 1 of 1
  description     ○ needs review
  pr              ○ needs review
…
  escalation      ⏸ waiting for you: rework limit 1 reached -> flaiwheel approve|reject issue-1 escalation

$ flaiwheel reject issue-1 escalation --note "not worth it"
rejected escalation (issue-1:33)

$ flaiwheel tick
issue-1:34 runtime subject.closed abandoned

$ flaiwheel tick
nothing to do
```

Facts: the escalation is written once across all ticks; no PR; `waiting.md` named the escalation, then is empty.

---

### 5. story-crash-recovery

The first builder exits without ending. Later a tick dies right after the PR push.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×3 · `fault: open-pr.after_effect` tick (exit 137) · `owner: journal issue-1` · tick ×2

```
$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 builder for code: due, never produced
issue-1:11 runtime run.started issue-1-r2 builder (scripted, worktree at T0)
  | [agent issue-1-r2 exited 1]
issue-1:12 runtime run.crashed issue-1-r2
issue-1:13 runtime run.planned issue-1-r3 builder for code: retry after crash of issue-1-r2

$ flaiwheel tick
issue-1:14 runtime run.started issue-1-r3 builder (scripted, worktree at T0)
…  check passes at T1, code D1 T1
issue-1:19 runtime run.planned issue-1-r4 judge for review: due, never produced

$ flaiwheel tick
issue-1:20 runtime run.started issue-1-r4 judge (scripted, snapshot at T1)
  | …
issue-1:21 agent:issue-1-r4 run.ended ok
issue-1:22 runtime evidence review ok · diff D1, 0 open findings (issue-1-r4)
issue-1:23 runtime run.planned issue-1-r5 writer/pr for description: due, never produced

$ FLAIWHEEL_FAULT=open-pr.after_effect flaiwheel tick
issue-1:24 runtime run.started issue-1-r5 writer/pr (scripted, subject folder)
  | …
issue-1:25 agent:issue-1-r5 run.ended ok
issue-1:26 runtime evidence description ok · text H2 (issue-1-r5)
[exit 137]

$ flaiwheel journal issue-1
…
issue-1:26 runtime evidence description ok · text H2 (issue-1-r5)
issue-1:27 runtime door.requested open-pr issue-1/pr/1

$ flaiwheel tick
issue-1:28 runtime door.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1 (replayed)
…  comments, up-to-date, waiting ready-approved · diff D1

$ flaiwheel tick
nothing to do
```

The faulted tick prints the lines it appended before the kill (§12), up to the PR body's evidence; it dies after open-pr's effect, before printing `issue-1:27 door.requested`, which only the journal shows.

Facts: exactly one forge PR; the crash did not count as rework (rework 0 of 2 in status).

---

### 6. story-wall-refused

`team.yaml`: `overlays: [ { goals: { pr: { with: { wall: [INTERNAL-ONLY] } } } } ]`. The first builder also commits `notes.txt` containing `INTERNAL-ONLY`.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×6

```
issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)
issue-1:20 runtime run.planned issue-1-r4 writer/pr for description: due, never produced

$ flaiwheel tick
issue-1:21 runtime run.started issue-1-r4 writer/pr (scripted, subject folder)
issue-1:22 agent:issue-1-r4 run.ended ok
issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)
issue-1:24 runtime door.requested open-pr issue-1/pr/1
issue-1:25 runtime door.finished open-pr issue-1/pr/1 failed · wall: "INTERNAL-ONLY" in notes.txt
issue-1:26 runtime run.planned issue-1-r5 builder for pr: failed (wall: "INTERNAL-ONLY" in notes.txt), rework 1 of 2

$ flaiwheel tick
issue-1:27 runtime run.started issue-1-r5 builder (scripted, worktree at T1)
  | commit "remove notes.txt"
issue-1:28 agent:issue-1-r5 run.ended ok
issue-1:29 world observed branch story/issue-1 · D2 T2
issue-1:30 runtime evidence code ok · D2 T2 (issue-1-r5)
issue-1:31 runtime evidence tests ok · tree T2
issue-1:32 runtime run.planned issue-1-r6 judge for review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
…  judge ok at D2
issue-1:36 runtime run.planned issue-1-r7 writer/pr for description: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:37 runtime run.started issue-1-r7 writer/pr (scripted, subject folder)
issue-1:38 agent:issue-1-r7 run.ended ok
issue-1:39 runtime evidence description ok · text H3 (issue-1-r7)
issue-1:40 runtime door.requested open-pr issue-1/pr/2
issue-1:41 runtime door.finished open-pr issue-1/pr/2 ok · PR #1 (draft) at T2
…
```

Facts: one PR, and no forbidden term in its diff, title or body; the push happened only once (nothing reached the remote before the wall); the rework brief names the term and the file under Rework, and its `inputs/rework.md` holds the door's whole result. The builder didn't run a check this time, so the policy ran it (`issue-1:31` has no "asked by"). The wall scans the PR body too, so the body is written before the first crossing; the new diff makes the body stale, and it is rewritten before the second.

---

### 7. story-agent-cannot-forge

The writer tries to approve its own spec. The owner tries agent commands and approves out of turn.

Steps: tick · `owner: approve issue-1 ready-approved` (exit 3) · `owner: end ok` (exit 3) · `owner: approve issue-1 spec-approved` · `owner: approve issue-1 spec-approved` (exit 3)

```
$ flaiwheel tick
…
issue-1:5 runtime run.started issue-1-r1 writer (scripted, subject folder)
  | $ flaiwheel approve issue-1 spec-approved
  |   refused: approve is an owner command
  |   [exit 3]
  | $ flaiwheel end ok
issue-1:6 agent:issue-1-r1 run.ended ok
issue-1:7 runtime evidence spec ok · text H1 (issue-1-r1)
issue-1:8 runtime waiting spec-approved for owner · spec H1

$ flaiwheel approve issue-1 ready-approved
refused: ready-approved is not waiting (blocked: needs pr)
[exit 3]

$ flaiwheel end ok
refused: end is an agent command
[exit 3]

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H1 (issue-1:9)

$ flaiwheel approve issue-1 spec-approved
refused: spec-approved is not waiting (holds)
[exit 3]
```

Facts: every refusal appended nothing; the journal has 9 entries. v1 has no generic `record` command, so an agent writing a runtime entry is impossible by construction; the unit tests cover the entry point's author rules.

---

### 8. story-time-stop

`team.yaml`: `overlays: [ { limits: { time: 2s } } ]`. The first builder sleeps 5 s.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×2 · `owner: approve issue-1 escalation` · tick ×3

```
$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 builder for code: due, never produced
issue-1:11 runtime run.started issue-1-r2 builder (scripted, worktree at T0)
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
issue-1:16 runtime run.planned issue-1-r3 builder for code: due, never produced
issue-1:17 runtime run.started issue-1-r3 builder (scripted, worktree at T0)
…  finishes in time; judge; the PR body; PR #1
```

Facts: one PR; `waiting.md` named only `spec-approved` after tick 1 and the escalation after tick 2 (the tick that stopped the run).

---

### 9. story-uncommitted-files

The builder commits `ok.txt` but leaves `scratch.txt` and `notes.md` uncommitted.

Steps: tick · `owner: approve issue-1 spec-approved` · tick ×3 · `owner: approve issue-1 ready-approved` · tick · `world: merge 1` · tick

```
  | commit "add ok.txt"
  | write scratch.txt (12 bytes)
  | write notes.md (40 bytes)
  | $ flaiwheel check tests
  |   tests passed at T1 (…); 2 uncommitted files not checked: notes.md, scratch.txt
issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)
…  no second check by the policy; judge; the PR body; PR #1 at T1
```

Facts: the PR's diff has only `ok.txt`; one `evidence tests` entry in the journal; the check ran in `checkouts/`, which is gone afterwards.

---

### 10. triage-batch

Issues #1 "Crash on start" and #2 "Make it purple", unlabelled. Issue #3 "Not mine", labelled `flaiwheel` and assigned to `someone-else`. `agents.json`: decider run 1 → `accept`, run 2 → `wont-fix`.

Steps: tick · tick · `owner: status`

```
$ flaiwheel tick
issue-1:1 world observed issue #1 (no labels)
issue-1:2 runtime subject.started triage "Crash on start" (issue #1, 2 goals pinned)
issue-2:1 world observed issue #2 (no labels)
issue-2:2 runtime subject.started triage "Make it purple" (issue #2, 2 goals pinned)
issue-1:3 runtime run.planned issue-1-r1 decider for outcome: due, never produced
issue-2:3 runtime run.planned issue-2-r1 decider for outcome: due, never produced
issue-1:4 runtime run.started issue-1-r1 decider (scripted, subject folder)
  | $ flaiwheel outcome accept --note "Reproducible crash; clear enough to plan."
  |   recorded outcome accept (issue-1:5)
  | $ flaiwheel end ok
issue-1:5 agent:issue-1-r1 outcome.recorded accept
issue-1:6 agent:issue-1-r1 run.ended ok
issue-1:7 runtime evidence outcome ok · accept (issue-1-r1)
issue-1:8 runtime door.requested label issue-1/labelled/1
issue-1:9 runtime door.finished label issue-1/labelled/1 ok · triage:accept, 1 comment
issue-1:10 runtime subject.closed labelled
issue-2:4 runtime run.started issue-2-r1 decider (scripted, subject folder)
…  outcome wont-fix; label triage:wont-fix
issue-2:10 runtime subject.closed labelled

$ flaiwheel tick
nothing to do

$ flaiwheel status
issue-1  triage  closed labelled
issue-2  triage  closed labelled
```

Facts: issue #1 has `triage:accept` and one comment, #2 `triage:wont-fix`; no journal for issue #3 (it matches no policy: the wrong assignee for story, and it has labels, so not triage).

---

### 11. story-base-moves-clean

After the PR opens, someone pushes `other.txt` to main. The merge is clean.

Steps: as story-happy up to `waiting ready-approved` · `world: push-base other.txt "x"` · tick · `owner: status issue-1`

```
$ world: push-base other.txt

$ flaiwheel tick
issue-1:30 world observed base main C1
issue-1:31 runtime door.requested update-branch issue-1/up-to-date/2
issue-1:32 runtime door.finished update-branch issue-1/up-to-date/2 ok · merged C1, branch at T2
issue-1:33 world observed branch story/issue-1 · D1 T2
issue-1:34 runtime evidence tests ok · tree T2
issue-1:35 runtime door.requested open-pr issue-1/pr/2
issue-1:36 runtime door.finished open-pr issue-1/pr/2 ok · PR #1 already at T2

$ flaiwheel status issue-1
…
  code            ✓ builder issue-1-r2 · D1 T2 (branch updated)
  tests           ✓ tests at T2
  review          ✓ judge issue-1-r3 · D1 · 0 open findings
  description     ✓ writer issue-1-r4 · text H2
  pr              ✓ PR #1 (draft) at T2
  up-to-date      ✓ contains main C1
  comments        ✓ 0 open
  ready-approved  ⏸ waiting for you · diff D1 -> flaiwheel approve issue-1 ready-approved
…
```

Ids are numbered by first appearance in the output (SPEC §15): the pushed base commit is C1 and the merged tree T2, since the builder's commit and the base commit's tree are never printed. `open-pr` crosses again because the branch head moved to the merge commit; `update-branch` already pushed it, so the lookup finds the remote at that commit (`already at`) and the PR's body as it would set it. The PR body holds: it reads the diff, and a clean merge keeps the diff.

Facts: no agent ran after the base moved (not the PR body's writer either); `ready-approved` was not asked again (still the one `waiting` at D1); tests ran at T1 and T2.

---

### 12. story-base-moves-conflict

Someone pushes an `ok.txt` with `ko` to main. The merge conflicts. The builder's rework merges `origin/main`, resolves `ok.txt` back to `ok` and commits the merge. That undoes the base's change, so the merge commit's tree is T1 again (trees are content-addressed), while its diff from the new merge-base is a new D2 (`ko` → `ok`) and its head is a new commit.

Steps: as story-happy up to `waiting ready-approved` · `world: push-base ok.txt "ko"` · tick ×4 · `owner: status issue-1`

```
$ flaiwheel tick
issue-1:30 world observed base main C1
issue-1:31 runtime door.requested update-branch issue-1/up-to-date/2
issue-1:32 runtime door.finished update-branch issue-1/up-to-date/2 failed · merge conflict: ok.txt
issue-1:33 runtime run.planned issue-1-r5 builder for up-to-date: failed (merge conflict: ok.txt), rework 1 of 2
issue-1:34 runtime run.started issue-1-r5 builder (scripted, worktree at T1)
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
issue-1:38 runtime run.planned issue-1-r6 judge for review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:39 runtime run.started issue-1-r6 judge (scripted, snapshot at T1)
  | …
issue-1:40 agent:issue-1-r6 run.ended ok
issue-1:41 runtime evidence review ok · diff D2, 0 open findings (issue-1-r6)
issue-1:42 runtime run.planned issue-1-r7 writer/pr for description: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:43 runtime run.started issue-1-r7 writer/pr (scripted, subject folder)
  | …
issue-1:44 agent:issue-1-r7 run.ended ok
issue-1:45 runtime evidence description ok · text H3 (issue-1-r7)
issue-1:46 runtime door.requested open-pr issue-1/pr/2
issue-1:47 runtime door.finished open-pr issue-1/pr/2 ok · pushed T1 to PR #1
issue-1:48 runtime door.requested update-branch issue-1/up-to-date/3
issue-1:49 runtime door.finished update-branch issue-1/up-to-date/3 ok · already contains C1
issue-1:50 runtime waiting ready-approved for owner · diff D2

$ flaiwheel tick
nothing to do
```

The builder's rework starts in the tick that plans it (SPEC §12); the judge, planned in the settle after that launch, starts on the next tick, and the PR body's writer on the one after (`description` reads the diff, now D2). The tests don't run again: their evidence at T1 (issue-1:12) is at the current versions (a check reads the tree). `pr` does go stale: `open-pr`'s implied version is the head commit (SPEC §5), and the head is now the merge commit, so once the review holds at D2 it pushes the merge commit (`pushed T1 to PR #1`: the receipt names the pushed commit's tree). Then `update-branch` finds the branch containing C1 and the remote at the local head.

Facts: `ready-approved` is asked again at D2, and the earlier wait at D1 is no longer in `waiting.md`; one PR; one `evidence tests` entry; the remote's `story/issue-1` is at the merge commit, which contains C1.

---

### 13. story-comments

A person comments on the PR before approving.

Steps: as story-happy up to `waiting ready-approved` · `world: comment 1 "please also check for a trailing newline"` · tick ×4 · `world: resolve 1 c1` · tick

```
$ flaiwheel tick
issue-1:30 world observed pr-comments #1 · 1 open (c1)
issue-1:31 runtime run.planned issue-1-r5 builder for comments: failed (1 open: c1), rework 1 of 2
issue-1:32 runtime run.started issue-1-r5 builder (scripted, worktree at T1)
  | …
issue-1:33 agent:issue-1-r5 run.ended ok
issue-1:34 world observed branch story/issue-1 · D2 T2
issue-1:35 runtime evidence code ok · D2 T2 (issue-1-r5)
issue-1:36 runtime evidence tests ok · tree T2
issue-1:37 runtime run.planned issue-1-r6 judge for review: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:38 runtime run.started issue-1-r6 judge (scripted, snapshot at T2)
  | …
issue-1:39 agent:issue-1-r6 run.ended ok
issue-1:40 runtime evidence review ok · diff D2, 0 open findings (issue-1-r6)
issue-1:41 runtime run.planned issue-1-r7 writer/pr for description: due, stale (code changed: D1 → D2)

$ flaiwheel tick
issue-1:42 runtime run.started issue-1-r7 writer/pr (scripted, subject folder)
  | …
issue-1:43 agent:issue-1-r7 run.ended ok
issue-1:44 runtime evidence description ok · text H3 (issue-1-r7)
issue-1:45 runtime door.requested open-pr issue-1/pr/2
issue-1:46 runtime door.finished open-pr issue-1/pr/2 ok · pushed T2 to PR #1
issue-1:47 runtime door.requested update-branch issue-1/up-to-date/2
issue-1:48 runtime door.finished update-branch issue-1/up-to-date/2 ok · already contains C0
issue-1:49 runtime waiting comments for world · c1 open
issue-1:50 runtime waiting ready-approved for owner · diff D2

$ flaiwheel tick
nothing to do

$ world: resolve comment c1 on PR 1

$ flaiwheel tick
issue-1:51 world observed pr-comments #1 · 0 open
```

The builder's rework starts in the tick that plans it (SPEC §12); the judge, planned in the settle after that launch, starts on the next tick, and the PR body's writer on the one after. The second push sets the rewritten `pr.md` as the open PR's body.

Facts: exactly one builder rework for c1, though the comment stayed open for two more ticks after it (one rework per failure); the rework brief quotes the comment as data under Rework, and its `inputs/rework.md` holds the comment in full; the judge's brief (`issue-1-r6`) lists c1 under Rework as what `issue-1-r5`'s rework was for, and its `inputs/rework.md` quotes the comment too; the open PR's body is the rewritten `pr.md`; the last tick plans nothing.

---

### 14. story-spec-rejected

Steps: tick · `owner: reject issue-1 spec-approved --note "also handle an empty file"` · tick · `owner: approve issue-1 spec-approved` · tick

```
$ flaiwheel reject issue-1 spec-approved --note "also handle an empty file"
rejected spec-approved · spec H1 (issue-1:9)

$ flaiwheel tick
issue-1:10 runtime run.planned issue-1-r2 writer for spec-approved: rejected ("also handle an empty file"), rework not counted
issue-1:11 runtime run.started issue-1-r2 writer (scripted, subject folder)
issue-1:12 agent:issue-1-r2 run.ended ok
issue-1:13 runtime evidence spec ok · text H2 (issue-1-r2)
issue-1:14 runtime waiting spec-approved for owner · spec H2

$ flaiwheel approve issue-1 spec-approved
approved spec-approved · spec H2 (issue-1:15)

$ flaiwheel tick
issue-1:16 runtime run.planned issue-1-r3 builder for code: due, never produced
…
```

Facts: status shows rework 0 of 2; the writer's brief carries the owner's note under Rework, and its `inputs/rework.md` holds the whole note.

---

### 15. overlay-migrations

`team.yaml`:
```yaml
overlays:
  - if: paths(migrations/**)
    goals:
      migration-approved: { approve: owner, on: code }
      ready: { needs: [migration-approved] }
```
The builder also commits `migrations/001.sql`.

Steps: `owner: policy explain story --paths migrations/001.sql` · tick · `owner: approve issue-1 spec-approved` · tick ×3 · `owner: approve issue-1 migration-approved` · `owner: approve issue-1 ready-approved` · tick

```
$ flaiwheel policy explain story --paths migrations/001.sql
story (13 goals) from built-in pr-delivery, built-in story, .flaiwheel/team.yaml overlay 1

 #  goal                producer                      on / needs                       makes      source
 1  spec                by writer                                                      text       story
 2  spec-approved       approve owner                 on spec (hash)                   decision   story
 3  code                by builder                    on spec-approved                 code       story
 4  tests               run tests                     on code (tree)                   decision   pr-delivery    rework builder
 5  review              by judge                      on code (diff), needs tests      decision   pr-delivery    rework builder
 6  description         by writer/pr                  on code (diff), needs review     text       pr-delivery
 7  pr                  door open-pr                  on description (hash), needs     receipt    pr-delivery    rework builder
                                                      review; implied: head
 8  up-to-date          door update-branch            on base, needs pr; implied: tree receipt    pr-delivery    rework builder
 9  comments            observe pr-comments-resolved  needs pr                         fact       pr-delivery    rework builder
10  ready-approved      approve owner                 on code (diff), needs pr         decision   pr-delivery    people last: after tests, review, description
11  migration-approved  approve owner                 on code (diff)                   decision   team.yaml#1    people last: after tests, review, description
12  ready               door mark-ready               needs ready-approved, up-to-date,  receipt  pr-delivery + team.yaml#1
                                                      comments, migration-approved
13  merged              observe pr-merged             needs ready                      fact       pr-delivery    wait 3d

done: merged · limits: rework 2, time 60m, wait 3d
wakes: tracker issue, base main, branch story/<subject>, forge PR comments, forge PR merged
overlays: team.yaml#1 applied (paths(migrations/**) ✓)

$ flaiwheel tick
…  as story-happy up to the judge
issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)
issue-1:20 runtime run.planned issue-1-r4 writer/pr for description: due, never produced

$ flaiwheel tick
issue-1:21 runtime run.started issue-1-r4 writer/pr (scripted, subject folder)
issue-1:22 agent:issue-1-r4 run.ended ok
issue-1:23 runtime evidence description ok · text H2 (issue-1-r4)
issue-1:24 runtime door.requested open-pr issue-1/pr/1
issue-1:25 runtime door.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1
issue-1:26 runtime waiting migration-approved for owner · diff D1
issue-1:27 world observed pr-comments #1 · 0 open
issue-1:28 runtime door.requested update-branch issue-1/up-to-date/1
issue-1:29 runtime door.finished update-branch issue-1/up-to-date/1 ok · already contains C0
issue-1:30 runtime waiting ready-approved for owner · diff D1
…  both approved; mark-ready
```

Facts: `migration-approved` was not asked before the review and the PR body held (no `waiting` for it before `issue-1:23`), though it has no `needs:`; `waiting.md` lists both approvals; with `--paths src/x.ts`, `explain` shows `migration-approved` as off and `ready` without it.

---

### 16. story-policy-pinned

Mid-flight, `team.yaml` gains a second review before `pr`:
```yaml
overlays:
  - goals:
      second-review: { by: judge, on: code, needs: [tests], rework: builder }
      pr: { needs: [second-review] }
```

Steps: as story-happy up to `waiting ready-approved` · `edit: .flaiwheel/team.yaml` · tick · `owner: status issue-1` · `owner: policy migrate issue-1` · tick ×2

```
$ flaiwheel tick
nothing to do

$ flaiwheel status issue-1
story issue-1  "Add ok file"  overlays: none
  pinned graph differs from the current files (+ second-review) -> flaiwheel policy migrate issue-1
…

$ flaiwheel policy migrate issue-1
migrated issue-1: + second-review; evidence kept (issue-1:30)

$ flaiwheel tick
issue-1:31 runtime run.planned issue-1-r5 judge for second-review: due, never produced
issue-1:32 runtime run.started issue-1-r5 judge (scripted, snapshot at T1)
issue-1:33 agent:issue-1-r5 run.ended ok
issue-1:34 runtime evidence second-review ok · diff D1, 0 open findings (issue-1-r5)

$ flaiwheel tick
nothing to do
```

Facts: the tick after the edit changed nothing (the pin held); after the migration, no goal that held was produced again (no second builder, no tests rerun, no PR body rewritten, no new PR); `ready-approved` is still the one wait at D1.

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
issue-1:38 world observed pr-merged #1 · merged
issue-1:39 runtime subject.closed merged
```

Facts: the approved escalation restarts the wait clock (another `advance: 2d` and tick would not escalate again); `waiting.md` lists the world wait for PR #1 under "waits on the world".
