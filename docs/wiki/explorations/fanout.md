# Fan-out: epics and slices in the goal grammar

Status: **open**, not in v1 (SPEC §1). Built as an experiment on real git (branch `experiment/fanout`, 77cae3f to cd550f7, merged as d424928) on the code before the SPEC v1 rebuild of 2026-12-07; the rebuild left it out, so today's `src/` has no fan-out. The rulings F2–F6 below are still open. Written in the grammar of its day (`extends`, `without`, `by:` + `commits:`, `door:`, `observe:`, `needs:`, `on:`, `rework:`); since [goal-syntax.md](../decisions/goal-syntax.md) a door is an **action**, an observation a **wait**, a subject an **issue**, `needs:` is `requires:`, and there is no `extends` or `without`, so `epic` and `slice` would each be one flat file. Simulator, in the same old words: [sim/fanout.mjs](sim/fanout.mjs) (`bun docs/wiki/explorations/sim/fanout.mjs`).

## Question

Can `epic` and `slice` be written in the v1 grammar with no new grammar word and no fan-out branch in the kernel? Where does each special case of the prototype's [FANOUT.md](../../prototype/FANOUT.md) §6 and §9 go?

## Short answer

- **Yes.** Two policy files, one trigger, two doors, three observations and one reader. The experiment's kernel had zero fan-out branches; the kernel and loader took only the six general rules of §4 (5 files, +58 −10).
- **Most of FANOUT §6 and §9 goes away rather than moving.** Mirrors, repair, the epic's `@tree` rule, the planner-streak rule and the conflict-to-rework rule fall out of goal states, observations and `on: base`.
- **14 of 14 real-git scenarios pass** (conflicts, stale branches, crash replay, DAGs, re-plans). Real git found 4 bugs the simulator could not; two also hit `story` and were fixed (§4.1's runtime half, a door recording its implied version).
- **What is open is policy, not mechanics:** F2–F6.

## 1. The policies

```yaml
policy: epic
extends: story
starts: { issue: { labels: [flaiwheel, epic], assignee: owner, except: [hotfix] } }
goals:
  spec:     { by: writer, files: { spec.md: spec, slices.json: slices } }
  split:    { door: split, on: spec-approved, with: { child: slice } }
  children: { observe: children-merged, needs: [split], rework: spec }
  code:     { observe: integrated-tree, needs: [children] }        # story/<epic>, moved by slice merges
```

```yaml
policy: slice
extends: pr-delivery
starts: { child-of: { parent: epic } }
without: [ready-approved, ready, merged]
goals:
  deps:   { observe: deps-merged }
  code:   { by: coder, commits: true, needs: [deps] }
  landed: { door: merge-into-parent, needs: [review, up-to-date, comments], rework: code }
done: [landed]
```

- **`landed`, not `merged`:** in `pr-delivery` `merged` is observed; overriding it with a door would change its kind through `extends`, which `policy check` refuses.
- **`code` uses `needs: [deps]`, not `on:`:** a merged dependency stays merged, so nothing needs to go stale.
- **The epic keeps the whole delivery tail** and runs it on the integrated tree once every slice has landed.
- **Overlays fall into place** by call E: one hooking into `ready` skips `slice` and applies to the epic's PR; one hooking into `pr` applies to every slice and the epic.

## 2. The vocabulary

| Module | Kind | Declares |
|---|---|---|
| `child-of` | trigger | Subject id `<parent>-<slice>`. **The subject's base is `story/<parent>`**, so `on: base`, `open-pr`, `update-branch` and the worktree read it. The child ends `abandoned` when its parent closes other than merged. |
| `slices` | reader | Validates `slices.json` (ids, dependencies, cycles as written and after resolving replacements, sealed slices unchanged, `replaces` only for an abandoned slice) and hashes it. A bad table is refused at the run's end with every problem listed (Q8). |
| `split` | door | Creates a child subject for each sealed slice that has none (the only door that writes another subject's journal, each written whole). Replay finds the children that exist. |
| `merge-into-parent` | door | `git merge --no-ff` into `story/<parent>`, push by sha, mark the PR merged. Conflict: abort, fail naming the files. Records its implied tree. Drops an unpushed merge of its own before retrying. |
| `deps-merged` | observation | Pending until every `depends_on` is covered by a landed slice or one that stands for it (`replaces`, transitively). Waits on subjects (§4.6). |
| `children-merged` | observation | Over the latest split's table, excluding replaced slices: holds when all landed, fails when one is abandoned. |
| `integrated-tree` | observation | **Product kind code** (§4.5). |

## 3. Where FANOUT §6 and §9 went

Seven prototype kernel branches became zero. `afterLastRun`, missing `slices.planned`, mirrors and their repair, intake of slice merges: **gone**. The `split` request and its retry: the `split` door and §4.2. `deps.merged`: `code` needs `deps`. Abandoned slices: `children` fails and reworks `spec` (§5). Merge conflict: `up-to-date` goes stale when a sibling lands, `update-branch` fails, `rework: code` resolves it. The epic's `@tree`: `integrated-tree`. Cascade close: the trigger's end rule. Scripted `<goal>@<subject>` addressing: test harness only.

## 4. The general rules (built in the experiment)

1. **Done on own evidence** (now R1 and SPEC §7, for every policy). A `done` goal that is not off closes the subject when its own evidence holds at its current versions, even while blocked. Without it a slice's merge moves its own base, `up-to-date` goes stale and the slice merges again; `story` has the same shape when merging moves `main`. The runtime half: settle reads a blocked done goal's sensor again once it has been read.
2. **Approving an escalation retries** the failed goal that raised it. Already built.
3. **Rework is checked by product kind** at load. Now goal-syntax.md S8: an `if-fails:` target makes `$code` or is named in the failing goal's `redo-when:`.
4. **The trigger declares the subject's base,** and settle re-reads a base flaiwheel moves itself (`story/*`), so a sibling that landed earlier in the tick makes `up-to-date` stale before anything merges on the old view.
5. **An observation may declare product kind code** (`integrated-tree`).
6. **Waits on flaiwheel's own subjects don't count against `limits.wait`** (`waitsOnSubjects`): each sibling has its own limits.

## 5. The re-plan through `spec-approved`

"An abandoned slice escalates the parent" (the prototype-era owner decision) can't be written: approving that escalation has nothing to plan. Instead: the owner rejects the slice's escalation, which abandons it; `children` fails and reworks `spec`; the run writes a new table (sealed slices stay, a replacement names `replaces`); the new hash makes the owner approve at `spec-approved`, seeing the re-plan before any new slice exists. Costs: the re-plan counts against the epic's rework limit, and stopping an epic costs a run that ends stuck (F4).

## 6. Compared with norn

flaiwheel catches errors earlier: a bad table is refused before the owner approves it, and the approved hash covers the table; a same-file conflict surfaces at the slice's `update-branch`, not at the landing door; a half-merged state after a crash is cleaned up automatically. norn is ahead on maturity: real agent runs and person verbs for edge cases. Neither tests a slice taken over by another machine.

## Open: rulings F2–F6

- **F2** How do built-ins with overlapping labels choose? `epic` and `hotfix` overlap at equal specificity, which SPEC §4.2 now refuses at load. The experiment added `except:` to the `issue` trigger (not in today's code); alternatives are a narrower `starts` or implication ([policy-selection.md](policy-selection.md)).
- **F3** How are waits on flaiwheel's own subjects shown? The experiment wrote them as `waiting … for world` and hid them from `waiting.md`. Give them their own `who` or section.
- **F4** An owner `flaiwheel abandon <subject> --note`. `story` has the same gap; closing or unassigning the issue now withdraws it (R18), which covers a story but not a slice, which has no issue of its own.
- **F5** A run killed by the end rule writes no `run.stopped`. SPEC §6 now has `reason: closed` (R18), which would fit.
- **F6** One live run with a real slicing agent. Every scenario so far is scripted.
- Smaller: `split` loads policies itself, so a child's pinned graph can differ from the tick's view (pass the tick's graph); `explain` prints the repo base for a child policy; whether `spec-approved` binds the two files' hashes as one product.
