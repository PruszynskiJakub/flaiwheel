# Always-on policies: learning and simplification

Status: exploring, paper simulation only. Owner decisions (2026-12-04): calls 2–4 agreed as proposed; call 1 (issues or PRs for simplification) still open. Builds on [configurable-policies.md](configurable-policies.md) (door-derived YAML).

**Syntax superseded by [goal-policies.md](goal-policies.md) §8** (`starts:` with `per:`, a policy-level `if:`, the `file-issues` door). The YAML below is from an earlier draft (`@change`, `records:`, a `quick` policy that no longer exists). The simulation, the edge cases and the decisions still hold.

## Question

Every policy so far starts from an issue. How would door-derived policies behave for work nobody files?

- **learning**: learn from each merged PR.
- **simplification**: scan the code weekly for things to simplify.

## Short answer

They fit, with one new field and a handful of predicates.

- **One new field.** `on:` replaces `match:`. It is either an event from another subject or a schedule.
- **Neither should publish code directly.**
  - **learning** splits in two. It harvests lessons per merge, written to the journal only. A weekly distill turns recurring lessons into one PR that changes the skills.
  - **simplification** files a few issues, and they flow through the existing `quick` policy.
- **The simulation surfaced problems that need guards:**
  - learning learning from its own PRs, an endless loop
  - a flood of issues
  - re-proposing ideas the owner already rejected
  - scans when nothing changed
  - piled-up runs after a laptop was off

## The policies

```yaml
# learning: harvest, once per merged subject
name: learning
on: { event: pr.merged, policies: [story, quick, fix, release] }   # never learning-distill: loop guard
subject: learn-{source}
roles:
  learner: { template: analyst, skill: learn }    # read-only: repo + the source journal; records lessons
deliver:
  record.lessons:                                 # journal only: no PR, no issue
    - source.friction                             # kernel-evaluated: rework, refusals, findings, rejected gates, crashes, questions
    - lessons.recorded: { by: learner }
close:
  harvested: [lessons.recorded]
  smooth: [not-needed: source.friction]           # nothing went wrong: close without running an agent
limits: { run: 10m }
priority: background
```

```yaml
# learning-distill: weekly, turn recurring lessons into one reviewed change
name: learning-distill
on: { schedule: "mon 07:00", coalesce: true }
subject: distill-{week}
roles:
  distiller: { template: builder, skill: distill } # edits AGENTS.md, skills, recipes, checks; nothing else
deliver:
  publish.pr:
    - lessons.recurring(min: 2, unpublished)      # kernel-evaluated over all learn-* journals
    - implemented: { by: distiller }
    - review.done@change                          # the reviewer checks each change against its cited evidence
    - findings.blocking==0
    - pr.described@change                         # each lesson: what happened, where (journal seqs), what changes
  publish.ready: [gate.approved(ready)@change]    # always a person: this changes how every future agent works
close:
  merged: [pr.merged]
  quiet: [not-needed: lessons.recurring(min: 2, unpublished)]
priority: background
```

```yaml
# simplification: weekly scan; output is issues, not code
name: simplification
on: { schedule: "mon 06:00", coalesce: true }
subject: simplify-{week}
roles:
  scanner: { template: judge, skill: simplify-scan, records: [candidates] }   # read-only snapshot of base head
deliver:
  publish.issues:                                 # opens issues labelled flaiwheel:quick, a fingerprint in each body
    - base.moved_since(last: simplification)
    - open_issues(label: simplify) < 3            # backpressure
    - candidates.recorded: { by: scanner }
close:
  filed: [issues.opened]
  quiet: [not-needed: base.moved_since(last: simplification)]
  full:  [not-needed: open_issues(label: simplify) < 3]
limits: { run: 30m, issues_per_run: 2 }
priority: background
```

`not-needed: P` in `close` means "close if P is false and nothing has run yet". It lets the kernel skip the agent when the precondition fails. It is the one place a negation entered. It replaces the `quiet` end that agents report today, and it costs nothing because no run is planned.

## Simulation

The trace uses the prototype's watch format, `subject:seq actor kind detail`. It starts on Monday, week 49.

### Week 49: the loop runs once

```
06:00 tick
  simplify-2026-W49:1  world    schedule.fired  simplification W49
  simplify-2026-W49:2  runtime  subject.opened  policy simplification
      decide: base.moved_since(last) ✓ (14 commits since W48 at 9f1c2aa)
              open_issues(simplify) = 1 < 3 ✓
              candidates.recorded ✗ -> plan scanner
  simplify-2026-W49:3  runtime  run.started  simplify-2026-W49-r1 scanner (claude) at base a1b2c3d (snapshot)
  ... 11 min ...
  simplify-2026-W49:9  agent    want.record candidates (5)
        C1 two date helpers do the same thing         fp:dup-date-helpers
        C2 unused export formatLegacy in tasks.js     fp:unused-formatLegacy
        C3 AppSidebar duplicates the counts logic     fp:sidebar-counts
        C4 serve.js 404 handling                      fp:serve-404       (already open: #38)
        C5 inline storage migration                   fp:storage-migr    (closed wont-fix in W46)
  simplify-2026-W49:10 agent    end ok
      decide: publish.issues
  simplify-2026-W49:11 runtime  door.requested  publish.issues
        door: drop C4 (open issue with the same fingerprint), drop C5 (rejected fingerprint)
              cap: 3 left, room for 2 (3 - 1 open) -> file C1, C2; C3 is dropped, not queued, and found again next week if still true
  simplify-2026-W49:12 runtime  door.finished  publish.issues ok  #41 #42 (label flaiwheel:quick, simplify)
  simplify-2026-W49:13 runtime  subject.closed  filed

06:00:15 tick (intake)
  is-41:1  runtime  subject.opened  policy quick  (label flaiwheel:quick)
  is-42:1  runtime  subject.opened  policy quick
      -> ordinary quick flow: implementer, check, review, PR, ready gate
```

The simplification run never touched code. Its output became two ordinary subjects that get the full implement, check, review and gate pipeline.

```
Tue 10:12 world  is-42: pr.merged (clean: no rework, no findings, no refusals)
  learn-is-42:1  world    event.received  pr.merged from is-42
  learn-is-42:2  runtime  subject.opened  policy learning
      decide: source.friction ✗ -> close smooth (no run)
  learn-is-42:3  runtime  subject.closed  smooth

Tue 15:40 world  is-41: pr.merged after 1 rework round
  learn-is-41:1  world    event.received  pr.merged from is-41
      decide: source.friction ✓ (is-41:18 finding F1 blocking "removes formatLegacy, still imported by plugin/export.js";
                                 is-41:22 rework 1; is-41:25 check passed)
              -> plan learner
  learn-is-41:3  runtime  run.started  learn-is-41-r1 learner, brief carries the friction digest (built by code)
  learn-is-41:6  agent    want.record lessons
        L1 target: skill simplify-scan
           "An export is unused only when nothing in the repo imports it, plugin/ and scripts/ included.
            Grep the whole repo, not src/."
           evidence: is-41:18, is-41:22, simplify-2026-W49:9 (C2)
           fp: lesson:scan-unused-scope
  learn-is-41:7  agent    end ok
  learn-is-41:8  runtime  subject.closed  harvested
```

Most merges cost nothing. The kernel computes friction from the journal before any agent runs, so only the merge that went wrong paid for a learner. The learner's brief is a digest built by code: which refusals, findings and rework happened, with sequence numbers. The data mining is deterministic. The agent only interprets it.

```
Mon W50 07:00 tick
  distill-2026-W50:1  world  schedule.fired  learning-distill W50
      decide: lessons.recurring(min 2, unpublished): lesson:scan-unused-scope seen 1 time ✗
              -> close quiet (no run)
```

One occurrence is an anecdote. The distill waits.

### Week 51: the lesson recurs and is published

```
Mon W50 06:00  simplification W50 files #47 "unused helper parseHash"
Wed W50        is-47 merged after 1 rework (helper used by e2e/smoke.ts)
               learn-is-47 records L1 again (same fp lesson:scan-unused-scope), evidence is-47:15

Mon W51 07:00
  distill-2026-W51:1  world    schedule.fired
      decide: lessons.recurring ✓ (lesson:scan-unused-scope × 2: learn-is-41:6, learn-is-47:5)
              -> plan distiller
  distill-2026-W51:4  runtime  run.started  distiller (builder) on branch learning/W51
        edits .claude/skills/simplify-scan/SKILL.md: one rule, citing both incidents
  distill-2026-W51:7  agent    end ok
  distill-2026-W51:8  runtime  run.started  reviewer: is each change backed by its cited evidence? anything beyond it?
  distill-2026-W51:11 runtime  door.finished  publish.pr ok  PR #49 "Lessons W51: scan unused exports repo-wide"
  distill-2026-W51:12 runtime  gate.waiting  ready
Tue  owner approves, merges
  distill-2026-W51:15 runtime  subject.closed  merged
        lesson:scan-unused-scope -> published (PR #49, merged)
  (no learn-distill-2026-W51 subject: learning's `on.policies` excludes learning-distill)
```

### Weeks 52 to 3: measuring whether the lesson worked

The lesson has a fingerprint, so the journal can answer whether it worked. Count the friction events that match `lesson:scan-unused-scope` before and after PR #49. If simplification issues stop reworking over removed exports, the lesson worked. If the count doesn't move, the next distill can propose reverting or rewording it. This is the "teach about mistakes" loop from the original problem statement, with numbers behind it.

## Edge cases the simulation surfaced

| Situation | Without a guard | Guard |
|---|---|---|
| A learning PR merges | learning harvests from its own PR, distill publishes about it: an endless loop | `on.policies` lists sources explicitly; `learning-distill` is never one |
| Laptop off in weeks 50 and 51 | three scans queue on Monday of week 52 | `coalesce: true`: one subject for the latest period, earlier ones recorded as `schedule.skipped` |
| No commits since the last scan | a 30-minute agent run finds the same things | `base.moved_since(last)` is false, so close quiet with no run |
| Scan finds 20 things | 20 issues, the owner stops reading them | `open_issues(simplify) < 3` plus `issues_per_run: 2`; the rest are found again next week if still true |
| Owner closes #42 as wont-fix | refiled every week | fingerprint marked rejected; the door drops it for good (until the owner reopens) |
| Owner rejects the distill PR | the same lesson re-proposed next week | lesson fingerprint marked rejected; re-proposed only if its evidence count doubles |
| Five merges in one afternoon | five learners compete with story work | `priority: background`: at most one background run at a time, and never while a story run is planned |
| Simplification run on a dirty or moving base | judges a tree that's changing | the judge template always works in a snapshot of base head, bound `@base` |
| A schedule replays during recovery | fires twice | `schedule.fired` is a journaled world event keyed by period: replay is idempotent like every door |

## What the model needs beyond the configurable-policies port

1. **`on:` triggers**, replacing `match:`:
   - `event:` names a source event (`pr.merged`) and the source policies.
   - `schedule:` names a time spec, plus `coalesce`.

   Both become journaled world events. The clock is read once, at the tick, and recorded, so replay stays deterministic.
2. **`subject:` naming from the trigger** (`learn-{source}`, `simplify-{week}`). The name is the dedupe key: one subject per source merge, one per period.
3. **Subjects without an issue.** There is no tracker item to comment on or label. Output goes through doors that create things (issues, PRs) or through the journal.
4. **Cross-subject read access**: learning reads the source subject's journal, and distill reads all `learn-*` journals. Read-only, through code-built digests in the brief; agents never parse journals themselves.
5. **New role template `analyst`**: read-only on the repo and on the journals it's given; records data only.
6. **New predicates**, all computed by the kernel from journals and the forge:
   - `source.friction`
   - `lessons.recurring(min, unpublished)`
   - `base.moved_since(last: policy)`
   - `open_issues(label) < n`
7. **New doors:**
   - `record.lessons`: journal only, so no receipt for the world is needed.
   - `publish.issues`: dedupes by fingerprint, honours rejected fingerprints, caps the count.
8. **`not-needed:` in `close`**: close without running when a precondition is false.
9. **`priority: background`** and at most one background run at a time.
10. **Fingerprints** on candidates and lessons, with a state: open, rejected or published. This is the memory that keeps always-on work from nagging.

## Design calls this makes

1. **Should simplification publish issues or PRs?** *Still open.* Proposal: issues. A weekly PR bundles unrelated changes and gets reviewed badly. Issues reuse `quick` and let the owner say no cheaply. The cost is one more step before anything ships.
2. **Learning per merge, or only weekly?** *Agreed.* The proposal does both: cheap harvest per merge, gated publication weekly. Harvesting only weekly loses detail, because the friction digest is easiest to build fresh, while the subject's worktree and handoff still exist.
3. **What learning may change.** *Agreed.* The proposal limits it to AGENTS.md, skills, recipes and checks, never product code. The reviewer must tie each change to cited evidence, and the ready gate is mandatory. Learning steers every future agent, so it stays human-approved.
4. **Where lessons live before publication.** In flaiwheel's home (journals), not in the repo. Unpublished lessons are hypotheses, and the repo only gets what recurred and was approved.
5. **Is the recurrence threshold of 2 right?** *Agreed for now.* It's a guess. The before/after counts above would show whether it's too eager or too slow.
