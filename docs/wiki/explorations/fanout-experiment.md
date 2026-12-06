# Fan-out experiment: report

Status: experiment, built on branch `experiment/fanout` (commits 77cae3f to cd550f7) and merged to main in d424928. Still outside the v1 contract until rulings F1–F6 in the goal-policies ADR. It builds [fanout-goals.md](fanout-goals.md) for real, on real git, and compares the result with norn's slices. Nothing here is in v1. The readings and rulings taken along the way are in [NOTES.md](../../../NOTES.md) under "Experiment: fan-out (experiment/fanout)" and "Spec questions".

## Short answer

- **Yes, fan-out works in the v1 grammar.** Two policy files (`epic`, `slice`), one trigger, two doors, three observations and one end check. `src/kernel` has **zero** fan-out branches: `grep -rniE 'epic|slice|split' src/kernel src/loader` finds only JS `.slice()` and `.split()` calls, the same 8 lines as before.
- **Conflicts work.** Two slices editing one file: the second one sees the first one's merge in the same tick (settle re-reads the base), `update-branch` fails naming the file, one builder rework resolves it, tests and review run again, and the slice lands. `merge-into-parent` never sees the conflict.
- **Stale branches work.** A slice whose parent branch moved re-reads it, merges it cleanly, and runs tests again at the new tree, with no rework and no second review (the diff id doesn't change). `main` moving during an epic never reaches a slice: only the epic merges `main`, once, before `mark-ready`.
- **Real git found 4 bugs the simulator could not.** All 4 are fixed outside the kernel (3 in the runtime and one door, 1 in a test's expectation). Two of them would also hit plain `story`: done was not judged when the base moved in the same tick as the merge, and a replayed door lost its implied version.
- **14 of 14 scenarios pass after the fixes.** `bun test`: 628 pass, 0 fail (see the end of "What was built").
- **What is still open is policy, not mechanics.** Whether a skill may change what its capability does (`writer/slice`), how two built-ins with overlapping labels choose (`except`), how waits on flaiwheel's own subjects are shown, and an owner `abandon` command.

## What was built

| Part | Files |
|---|---|
| Policies | `src/policies/builtin/epic.yaml`, `src/policies/builtin/slice.yaml` |
| Trigger | `src/vocab/triggers/child-of.ts` (+ `.io.ts`): child id `<parent>-<slice>`, base `story/<parent>`, ends the child when the parent closes other than merged |
| Doors | `src/vocab/doors/split.ts` (+ `.io.ts`), `src/vocab/doors/merge-into-parent.ts` (+ `.io.ts`) |
| Observations | `deps-merged`, `children-merged`, `integrated-tree` in `src/vocab/observations/` |
| End check | `src/vocab/capabilities/ends/` (`END_CHECKS`, `writer/slice` validates `slices.json`, text hash over `spec.md` and `slices.json`) |
| Skill | `src/skills/flaiwheel-slice/` |
| Runtime | per-subject base (`src/runtime/repo.ts`), child ids (`src/schema/common.ts`), end rule and mid-tick base re-read (`src/runtime/tick.ts`), `subjectIssue` (`src/runtime/context.ts`), printer for door-made subjects, `waiting.md` filter |
| Tests | `test/integration/fanout-{observations,doors,endcheck}.test.ts`, `test/e2e/fanout-{chain,git,dag,failure}.test.ts`, plus unit tests in kernel-step, loader, schema-entries, vocab, util, tick-rules |

Kernel and loader changes, all general rules from fanout-goals §4:

| Rule (§4) | Change | Where |
|---|---|---|
| 4.1 done on own evidence | a `done` goal not off closes when its own evidence holds at current versions, even while blocked | `src/kernel/states.ts` `ownEvidenceHolds`, `src/kernel/step.ts` |
| 4.2 approving an escalation retries | already built, no change | NOTES Chunk 3 |
| 4.3 rework by product kind | the load check compares product kinds; a skill ref matches a `by:` producer exactly | `src/loader/validate.ts` |
| 4.4 trigger declares the base | trigger interface `base()`, settle re-reads a `story/*` base | `src/vocab/types.ts`, `src/runtime/tick.ts` (not kernel) |
| 4.5 observation of product code | `integrated-tree` declares `product: 'code'`; explain stops printing a wait limit for it | `src/loader/explain.ts` |
| 4.6 waits on subjects | `ObservationModule.waitsOnSubjects`; `limits.wait` skips such goals | `src/kernel/step.ts` `waitsOnSubjects` |

Kernel fan-out branches: **0.** The kernel and loader diff since da2ba80 is 5 files, 58 lines added and 10 removed: `src/kernel/{index,states,step}.ts`, `src/loader/{explain,validate}.ts`. The fixes commit cd550f7 touched neither.

Other changes to note: `issue` gained an `except:` param (vocabulary only) so `epic` and `hotfix` can both be built in; `Tick` and `Tick.refresh` are exported for tests; the rework refusal text changed.

`bun test` on cd550f7 plus this report: **628 pass, 0 fail, 2819 expect() calls, Ran 628 tests across 38 files.** `bunx tsc --noEmit`: clean.

## Scenario results

| Scenario | Expected | Observed (first run) | First run | After fixes |
|---|---|---|---|---|
| git-same-file-conflict | s2 sees s1's merge, update-branch fails on `shared.txt`, 1 builder rework, s2 lands with `s1+s2` | as expected; base seen in the same tick | pass | pass |
| git-main-moves-during-epic | no slice merges `main`; the epic merges it once before mark-ready; PR bases story, story, main | as expected; ready-approved asked once | pass | pass |
| git-stale-clean-update | s2 merges s1's merge cleanly, tests again, 1 judge run, no rework | as expected | pass | pass |
| git-resolution-tree-equals-earlier | resolution tree equals an earlier tree; 1 tests entry; pr crosses again with new head | as expected | pass | pass |
| git-crash-replay-doors | replayed split makes no duplicates; replayed merge-into-parent closes the slice | split fine; slice never closed, ticks went quiet | **fail** | pass |
| dag-chain | s2 starts on s1's merge, s3 on s2's; no conflict; `chain.txt` = s1,s2,s3 | as expected | pass | pass |
| dag-diamond | s4's deps go 0, 1 of 2, 2 of 2 | s2 and s3 land in one tick, s4 sees 0 then 2 of 2 | **fail** | pass (test corrected) |
| dag-independent-same-tick | 3 builders start in one tick; merges in subject order; no door fails | as expected | pass | pass |
| dag-deps-via-replaces | abandoned s2, writer re-plan refused once, s2b replaces s2, s3 lands on s2b | as expected | pass | pass |
| dag-subject-waits-ignore-wait-limit | after 4 days only the stuck slice escalates; waiting.md lists only that | no wait-limit escalation, but waiting.md listed deps and children waits as world waits | **fail** | pass |
| failure-replan-through-spec-approved | re-plan waits at spec-approved with a new hash; second split makes s2b | as expected | pass | pass |
| failure-replan-stuck-abandon-epic | writer stuck, owner rejects, epic and open child close abandoned, landed child stays | as expected | pass | pass |
| failure-split-door-retry | split fails, one escalation, approve retries, children start | as expected | pass | pass |
| failure-done-on-own-evidence | (A) slice closes after merge; (B) issue closes merged when merge and base move happen in one tick | A passed; B planned update-branch and opened a second PR | **fail** | pass |

Earlier chunk tests also pass: `two slices from slice files to the story branch` (fanout-chain), the 5 door retry tests from the c3 review, and the end-check tests in fanout-endcheck.

## Bugs found and fixed

| Bug | Cause | Fix | Hits story too? |
|---|---|---|---|
| Done not seen when the merge moves the base in the same tick (failure-done-on-own-evidence B) | `Tick.refresh` skipped every observe goal in state `blocked`, so `pr-merged` was never re-read and §4.1 had nothing to judge | `refresh` reads a blocked done goal's sensor if it was read before (`src/runtime/tick.ts`) | yes |
| Replayed merge-into-parent never closed the slice (git-crash-replay-doors) | replay built the request's versions after the base moved, so they were `{}`; the receipt was never current | the door records its implied `tree` in its versions, as update-branch and open-pr do (`merge-into-parent.io.ts`) | the replay pattern, yes |
| waiting.md listed sibling waits as waits on the world | `waitingItems` listed every world wait | skip waits whose observation sets `waitsOnSubjects` (`src/runtime/waiting.ts`); SPEC question filed | no |
| dag-diamond expected a 1-of-2 step | not a code bug: SPEC §6 writes on change and §12 settles in subject order | test corrected | no |
| Unpushed local merge blocked every later crossing (c3 review) | merge then push; a failed push left `story/<parent>` ahead of the remote | drop unpushed merges made by this door, merge again | no |
| End check passed a table split refused (c4 review) | end check defaulted `depends_on`, split required it | end check requires it too | no |
| `slices.json` not in the approved hash (c3 review) | text hash covered `spec.md` only | `writer/slice` hashes both (c4) | no |
| Child's first lines never printed (c4) | tick prints only what it appends | print a door-made subject whole after its door | no |

## Design problems still open

- **A skill changes what its capability does.** `writer/slice` refuses `end ok` on a bad table and hashes two files. SPEC §2 says a skill never does that. Built as a vocabulary registry (`END_CHECKS`). Needs a ruling: allow it in SPEC, or make slicing its own capability or door.
- **Overlapping built-ins.** `epic` and `hotfix` overlap at equal specificity, which SPEC §4.2 refuses. Built with `except: [hotfix]`, a change to v1's `issue` trigger. Needs a ruling: `except`, a tie-break, or policy precedence.
- **Waits on subjects in waiting.md.** The kernel writes them as `waiting … for world`. The experiment hides them. SPEC needs a `who` or a section.
- **No owner `abandon`.** Stopping an epic still costs a writer run that ends stuck (failure-replan-stuck-abandon-epic). fanout-goals §5 proposes `flaiwheel abandon <subject> --note`; `story` needs it too.
- **split loads policies itself.** It calls `loadRepo` inside the door, so a child's pinned graph can differ from the tick's view. Fix: pass the tick's loaded graph.
- **The end rule leaves a run unended.** When the parent closes, a child's live run is killed but no `run.stopped` is written, because SPEC §6 allows only `time` as its reason.
- **Rework with no produced goal.** Its evidence has `versions: {}`; a reacting goal with no versions at all would read it as current. No policy has one today.
- **`explain` prints the repo base** for a child policy, because it has no subject.
- **No live run.** Every scenario uses scripted agents. A real `writer/slice` run has not been tried.
- **The re-plan uses the epic's rework budget,** shared with review reworks ("rework 1 of 2").

## flaiwheel vs norn

norn runs (from `/Users/jakubpruszynski/Projects/norn`, read only):

| Command | Pass | Fail |
|---|---|---|
| integration `slices.test.ts` + `update-branch.test.ts` | 15 | 0 |
| kernel `golden.test.ts` (incl. `slice-plans.json`, `base-stale-at-merge.json`) | 138 | 0 |
| throwaway probe (A: depends_on chain; B: stuck slice and recovery), kept outside norn | 2 | 0 |

| Topic | norn (evidence) | flaiwheel (test) | Better and why |
|---|---|---|---|
| Plan and validation | slice files' front matter, re-read every tick; a bad plan parks the story after approval; a cycle surfaces only at decide time as `slices.blocked` (`runtime/src/slice-plan.ts`, golden gh-92, gh-93) | `end ok` refuses a bad table, cycles included, before the owner sees it; the approved hash covers the table; sealed rows can't change (fanout-endcheck tests, dag-deps-via-replaces) | **flaiwheel.** The owner approves exactly what is split, and errors never reach approval. norn's plan can change after start with no check (a norn gap). |
| Branches and base | worktree and branch per slice, cut from the story branch as it stands (`runtime/src/branches.ts`, probe A) | child base `story/<parent>`, branch `story/<child>` (fanout-observations: `subjectContext of issue-1-s1 has base story/issue-1`) | Even. Same shape. |
| Ordering | start each slice whose deps are done, all in one decision (`kernel/src/decide/story-slices.ts`) | `deps-merged` observation; independent slices start in one tick (dag-chain, dag-diamond, dag-independent-same-tick) | Even. flaiwheel needs no kernel code for it; norn has a slices step in the kernel. |
| Same-file conflict | found at integrate; the slice's own merge step resolves it, then integrate again (`vcs-git/src/steps/integrate.ts`, `slices.test.ts:274-320`) | found earlier, at the slice's update-branch after the base re-read; builder rework; tests and review run again (git-same-file-conflict) | **flaiwheel**, slightly. The conflict never reaches the landing door, and the resolved tree is tested and reviewed again by the normal rules. |
| Base stale during slices | nothing syncs the story branch while slices run; base handled by story steps before and after (`story.yaml`); no test for a conflict after slices | slices follow `story/<parent>` only; the epic merges `main` once after children land, then tests and review its integrated tree (git-main-moves-during-epic, git-stale-clean-update) | **flaiwheel.** Both keep `main` away from slices, but flaiwheel tests this over real git and re-tests the integrated tree. |
| update-branch while slices run | owner verb refused (`round_unfinished`) while any slice runs (`update-branch.test.ts:121-143`) | no owner verb; update-branch is a door the kernel plans per subject | norn is more explicit for a person; flaiwheel has no such verb to misuse. |
| Gates per slice vs story | gates belong to the workflow; one story gate on the plan; gate verbs route by key, ambiguous refused (`cli/src/commands/gate-support.ts`) | one `spec-approved` on the epic over the table hash; slices have no ready-approved (failure-replan-through-spec-approved) | Even. Same choice, one approval on the plan. |
| Slice stuck or abandoned | story waits until every open slice is stuck, then ends stuck; recovery takes two reruns, slice then story (probe B) | owner rejects the slice's escalation; `children-merged` fails; the epic's writer re-plans with `replaces`; owner approves the new hash (dag-deps-via-replaces, failure-replan-stuck-abandon-epic) | **flaiwheel.** Recovery is one owner decision and the owner sees the re-plan. norn's second rerun is easy to miss. Cost: a writer run when the owner only wants to stop. |
| Crash mid-integrate | integrate is idempotent if the slice is already an ancestor; a mid-merge worktree is refused for a person to clear (`vcs-git/src/merge.ts:20-27`) | replay finds the merge; an unpushed merge or `MERGE_HEAD` is cleaned up automatically (git-crash-replay-doors, fanout-doors retry tests) | **flaiwheel**, after the fix. It recovers the half-merged state itself. It also pushes every merge, where norn pushes only at the story's PR. |
| When the story goes to its PR | after every slice is done, then base-update, qa, publish (`story-slices.ts:22-25`) | `children-merged` holds, then `integrated-tree`, tests, review, pr into `main` (fanout-chain, git-main-moves-during-epic) | Even. Both re-check the whole tree before the PR. |

norn is ahead on maturity: it has run real agents and has person verbs for edge cases. flaiwheel is ahead on where errors are caught (before approval, before the landing door) and on keeping fan-out out of the kernel. Both lack a test for a slice taken over by another machine.

## What fanout-goals.md got right or wrong

Right:
- Zero kernel branches and no new grammar word. Held through 14 real-git scenarios.
- §4.1 is a real bug that also hits `story`. Real git proved it, and showed the kernel rule alone isn't enough: the runtime must also read the done goal's sensor while it is blocked.
- §4.2 retry by approval (failure-split-door-retry). It was already built.
- §4.3, §4.5 and §4.6 were needed exactly as written.
- §4.4: the mid-tick base re-read is what makes conflicts surface at update-branch, not at the landing door.
- §5: the re-plan through `spec-approved` works (failure-replan-through-spec-approved), with the refusal the doc predicted.

Wrong or missing:
- `starts: { child-of: epic }`: SPEC §4.3 takes params, so it is `{ child-of: { parent: epic } }`.
- It did not see that `epic` and `hotfix` overlap under SPEC §4.2.
- It did not see that `writer/slice` breaks SPEC §2 (a skill changing its capability).
- §6 left crash replay out. That is where one of the bugs was (the replay lost its implied version), and the unpushed-merge window was another.
- It did not say how sibling waits appear in `waiting.md`, or how a door-made subject gets printed.
- The diamond trace assumed s2 and s3 land in different ticks. Under SPEC §6 and §12 they don't.
- The refusal text differs (`refused: <n> problems to fix before …`); same meaning, exit 3.

## Next (rulings needed)

1. Bring §4.1 into v1 now with the runtime half (read a blocked done goal's sensor), and the "door records its implied version" rule for every door. Both hit `story` today.
2. Rule on `writer/slice`: may a skill ref declare its product files and an end check, or is slicing a capability or a door?
3. Rule on built-in overlap: `except` on `issue`, a tie-break, or policy precedence.
4. Rule on waits on subjects: their own `who` or `waiting.md` section, or listed under the world.
5. Rule on `flaiwheel abandon <subject> --note`.
6. Rule on the end rule's killed run: a `run.stopped` reason other than `time`, or leave it unended.
7. Then one live run with a real `writer/slice` agent before merging any of this.
