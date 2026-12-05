# Iteration 4: recurring tasks, on the protocol briefs

The same sandbox, now running the briefs and plugin from commit 16ee0a6:
- a frame and an "unattended" line;
- a Rework section first, and Retry when the role's previous run crashed or was stopped;
- Settled rulings and answers;
- a method line naming a `flaiwheel:<role>` skill;
- a Files section;
- an end protocol;
- a 4 KB handoff cap;
- a Claude Code plugin with the four role skills, a Stop hook and a SessionStart hook.

One issue, **#6, "Recurring tasks" (story)**, worded loosely like a real request: "like in Todoist, e.g. *Water the plants every monday* or *Pay rent every month*".

This time the owner **rejected the first spec on purpose**, with a note. The point was to see whether the reason reaches the next planner and is followed.

Briefs as the agents received them:
- [planner, after the rejection](brief-planner-rework.md)
- [implementer](brief-implementer.md)
- [implementer, recovery run](brief-implementer-recovery.md)
- [reviewer](brief-reviewer.md)

## What happened

| Step | Who | Result |
|---|---|---|
| is-6-r1 planner | claude, 10 turns, 95 s, $0.62 | Loaded `flaiwheel:plan`. A 12 KB spec grounded in the repo: base commit, the F1 guard, the existing `toEqual` tests it must not break, and a settled design for month-end clamping and overdue skipping. 12 criteria, each marked unit, app or diff. |
| Spec gate | owner | **Rejected, with a note:** "(1) drop yearly rules entirely … (2) Undo of a recurring completion must be idempotent … add a criterion for it." |
| is-6-r2 planner | claude, 7 turns, 41 s, $0.40 | The note was the first thing in the brief, under **Rework: address these first**. The planner changed exactly those two things. Yearly rules became out of scope ("the owner ruled them out"), with tests that "every year" stays plain text. Undo became a compare-and-set, `undoRecurringComplete(state, id, fromDue, toDue)`, with a new criterion, AC7a. Nothing else changed. |
| Spec gate | owner | approved |
| is-6-r3 implementer | claude, 25 turns, 205 s, $1.20 | Loaded `flaiwheel:implement`. Commit 1593b76: 6 files, +345/−19, 92 tests. The check passed at tree de0e60c. Then it ran `record end` **from its run folder**, where the brief had put the handoff, so the end stamped no tree (see the first finding below). |
| (stall) | runtime | The story sat idle: an ok end with no tree gave the reviewer nothing to review, and nothing said so. Fixed in cda482f, then the heartbeat was restarted. |
| is-6-r4 implementer | claude, 9 turns, 42 s, $0.37 | The recovery run: "why this run: is-6-r3 ended ok without a tree". It found the work already committed, re-ran the check at de0e60c and ended properly. |
| is-6-r5 reviewer | claude, 14 turns, 89 s, $0.69 | Loaded `flaiwheel:review`. It drove the built app in headless Chromium with the clock fixed at 2026-12-03, and wrote [one line of evidence for each of the 13 criteria](is-6-r5.md), including a double-click on Undo landing on 12-07, not 11-30. It also checked that the existing tests changed only by adding `recurrence: null`. No findings. |
| PR #4, ready gate, merge | runtime, then the owner | is-6 closed |

In total: 5 runs, about $3.28. **Refusals: 0.** The Stop hook never had to block, because every run recorded its end. No compaction happened, so the SessionStart hook did not fire.

## Proof

[drive.ts](drive.ts) runs against a clean clone of `story/is-6` after the check (92 pass, build OK). It types five tasks into quick add:
- "Water the plants every monday p3 #Home"
- "Pay rent every month p1 #Home"
- "Stand-up daily #Work"
- "Review metrics every 2 weeks p2 #Work"
- "Buy milk tomorrow"

It then double-clicks the complete circle and double-clicks Undo:

```
before: 2026-12-07
after double-click complete: 2026-12-14   toast: "Next: Dec 14"
after double-click undo:     2026-12-07
problems: none
```

![](screens/01-upcoming-recurring.png)
![](screens/03-completed-next-toast.png)

## What the protocol briefs changed

| | Iteration 3 | Iteration 4 |
|---|---|---|
| Owner's rejection reason reached the next planner | not tested (no rejection) | **yes**, first section, followed exactly |
| Role skills used | none existed | plan, implement, review each loaded by their first run; the replan and the recovery run didn't need them |
| Handoffs whole in the next brief | no: the reviewer's lost 1170 characters | **yes**: 4.0 KB, 4.0 KB and 2.7 KB, all under the cap |
| Reviewer ran the app, evidence for each criterion | yes | yes, plus the unhappy paths: double-click Undo, old data, and the test diff |
| Refusals | 0 | 0 |

## New findings

1. **Trees were stamped from the caller's folder.** The brief put the handoff in the run folder, the implementer ran `record end` from there, and the end had no tree. Fixed in cda482f: trees come from the folder `run.started` recorded, and an ok end with no tree now plans a fresh run instead of stalling silently. Both fixes have tests.
2. **The current rejection appears twice in the replanning brief:** under Rework, and again under Settled. Settled should list only earlier rulings, not the one the run is reworking.
3. **The rejection stays under Settled for every later role.** The implementer and reviewer briefs both carry "ruling at gate spec (reject): …", but by then that ruling is folded into the sealed spec. Once a spec is sealed after a rejection, Settled should drop the rulings the spec absorbed. They are noise for the implementer and the reviewer.
4. **In the recovery brief, "why this run" comes after the steps.** Without a Rework section, the reason sits at the bottom of Your job. A run planned because of a previous run's mistake should say so at the top, like Rework does.
