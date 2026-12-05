# Iteration 5: an epic sliced into a DAG, with real `claude -p` agents

Date: 2026-12-04. This was the first live run of fan-out (`docs/prototype/FANOUT.md`).
- **Sandbox:** the todo app as iterations 1–4 left it: React, Vite, shadcn/ui, dark mode, recurring tasks.
- **Issue:** #7, "Epic: labels, search and filters", labelled `flaiwheel` and `epic`.
- **Settings:** harness `claude`, `concurrency: 2`, rework limit 2.

The owner's actions were a spec rejection with a ruling, the spec approval, the ready approval, and the merge, done by hand as the client.

## What happened

| Step | Who | Result |
|---|---|---|
| Plan | planner, 14 turns, 207 s | A 16 KB spec and 4 slices, chained s1 → s2 → s3 → s4 "because they edit the same core files" |
| Spec gate | owner | **rejected**, with a ruling: depend on a slice only when you need its code; same files are fine; conflicts are reworked |
| Re-plan | planner, 8 turns, 26 s | Same spec. s2, s3 and s4 now each depend only on s1 ([slices-is-7.json](slices-is-7.json)) |
| Spec gate | owner | approved; `split` created `story/is-7` and the four slice subjects |
| s1 labels | implementer, then reviewer | merged into the story branch (PR #1), with no human gate |
| s2 label sidebar, s3 search | in parallel, 2 at a time | s3 merged first (PR #2) |
| s4 filters | started after s3 merged, so it contained search | merged cleanly (PR #4) |
| s2 | merge refused, **conflict** with s3 (`AppSidebar.tsx`, `MainView.tsx`, …); rework r3 merged the story branch in and resolved it; reviewed again | merge refused again, **conflict** with s4; rework r5 resolved it; reviewed again; merged (PR #3) |
| Epic | reviewer on the integrated tree | 2 non-blocking findings (logic in `useAppState` instead of `tasks.js`; case-insensitive label matching written in three places across slices) |
| Publish | runtime | the check passed on the integrated tree; PR #5 `story/is-7` → `main` |
| Ready gate, merge | owner | approved; merged by hand as the client; the epic and all four slices closed |

There were 15 agent runs. Claude Code reported about $13.50 in total. The integrated branch has 151 tests passing and builds. It's 17 files, about 1,030 lines, with merge commits per slice ([is-7.jsonl](is-7.jsonl) and one journal per slice).

## Proof: the merged app

[drive.ts](drive.ts) runs headless Chrome over CDP against a clean clone of `story/is-7`. It quick-adds eight tasks with `@labels`, opens a label view, searches, sets a filter query and reloads the page. There were no console errors.

| Screen | Shows |
|---|---|
| ![](screens/01-inbox-with-labels.png) | Label badges on rows; the Labels sidebar section with counts |
| ![](screens/02-label-view-errands.png) | The `@errands` view with Rename and Delete; overdue in red |
| ![](screens/03-search-pl.png) | Search "pl", matching "plan" and "plants" |
| ![](screens/04-filter-errands-today-or-p1.png) | Filter `@errands today \| p1`: the overdue p1 errand, the p1 rent, today's errand; tomorrow's errand left out |
| ![](screens/05-filters-after-reload.png) | After a reload the query and its results are still there |

## What the run taught us

1. **Fan-out works end to end with real agents.** It covered split, dependency order, parallel slices, merges into the story branch with no per-slice gate, two real conflicts resolved by rework, an integrated review and one ready gate.
2. **The slice skill pushed the planner toward a chain.** It says to make slices depend on each other when they "would edit the same lines". The planner read that as same files, and chained everything, which would have removed all parallel work. Fix the skill: depend only on code you need; shared files are normal, and conflicts are reworked.
3. **A merge conflict uses up rework rounds.** s2 hit its limit of 2 only because it merged last, twice. In a larger epic, the slice that keeps losing the merge race would escalate for no fault of its own. Count conflict reworks separately, or not at all.
4. **A rejected ready gate deadlocks a subject** (found by reading `src/kernel/next.ts`; not triggered here). A rejected spec gate re-plans and a rejected escalation abandons, but a rejected ready gate leaves nothing planned and nobody asked. This affects story too. It needs a rule (rework by the implementer with the owner's note) and a golden.
5. **`watch` didn't show the epic's spec gate waiting.** For an epic the CLI records the gate wait inside the planner's run, so the heartbeat log never printed it, and the owner found it only through `status`. Watch should print every subject's new owner-facing entries, whoever wrote them.
6. **Reviewers didn't catch a weak search highlight.** The match is a faint mark in dark mode, barely visible in screenshot 3. The slice reviewer and the epic reviewer both passed it. A browser check through the Check door would make visual criteria evidence instead of a claim.
7. **`output.json` can misreport a run.** When an agent starts a background process (the epic reviewer ran the app server), Claude Code's final result describes only the last turn: 1 turn, 2 s, although the run took minutes. Cost totals are still right. Run metrics should come from the whole session.
8. **Duplicated logic across slices** (the epic reviewer's F2) is what fan-out makes likely: each slice wrote its own case-insensitive label match. The epic review caught it as non-blocking. A shared helper declared in s1's criteria would have prevented it.
