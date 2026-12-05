# Fan-out in the goal grammar

Status: proposed, not built. Tried on 2026-12-04 against [docs/SPEC.md](../../SPEC.md), with a runnable simulator: [sim/fanout.mjs](sim/fanout.mjs) (`bun docs/wiki/explorations/sim/fanout.mjs`). Fan-out stays out of v1 ([decisions/goal-policies.md](../decisions/goal-policies.md)); this is the port the ADR names as "the first job then", done early to test the grammar against its hardest case.

## Question

Can `epic` and `slice` be written in the v1 grammar with no new grammar word and no fan-out branch in the kernel? Where does each special case of [FANOUT.md](../../prototype/FANOUT.md) §6 and §9 go?

## Short answer

- **Yes.** Two policy files, six vocabulary modules, zero kernel branches, no new grammar word. The simulator's kernel is v1 §7 as written, plus the fixes below. It runs the five prototype fan-out goldens by intent (chain, diamond, conflict, replace, abandon), and each one's facts hold.
- **Most of FANOUT §6 and §9 goes away rather than moving.** Mirrors, repair, the epic's `@tree` rule, the planner-streak rule, the `afterLastRun` skip and the conflict-to-rework rule fall out of goal states, observations and `on: base`.
- **The port found two bugs in v1 that also hit `story`, plus four places where the spec needs a sentence.** See "What the port found". They should be fixed in v1 now, whether fan-out comes back or not.
- **One owner decision changes shape:** an abandoned slice makes the epic's writer propose a re-plan for the owner to approve, instead of a bare escalation. This needs a ruling.

## 1. The policies

```yaml
policy: epic
extends: story
starts: { issue: { labels: [flaiwheel, epic], assignee: owner } }
goals:
  spec:     { by: writer/slice }                                   # spec.md + slices.json, one text hash
  split:    { door: split, on: spec-approved, with: { child: slice } }
  children: { observe: children-merged, needs: [split], rework: writer/slice }
  code:     { observe: integrated-tree, needs: [children] }        # story/<epic>, moved by slice merges
```

```yaml
policy: slice
extends: pr-delivery
starts: { child-of: epic }
without: [ready-approved, ready, merged]
goals:
  deps:   { observe: deps-merged }
  code:   { by: builder, needs: [deps] }
  landed: { door: merge-into-parent, needs: [review, up-to-date, comments], rework: builder }
done: [landed]
```

Choices:
- **`landed`, not `merged`.** In `pr-delivery`, `merged` is a fact. Overriding it with a door would change its kind through `extends`, which `policy check` refuses. So `slice` drops `merged` and adds `landed`.
- **`without` drops 3 of 9 goals.** That's exactly a third, so no warning. `slice` is the first policy that uses `without`, which finally meets the ADR's rule for growing the schema.
- **`code` uses `needs: [deps]`, not `on:`.** A dependency that has merged stays merged, so nothing needs to go stale.
- **The epic keeps the whole delivery tail** (tests, review, pr, up-to-date, comments, ready-approved, ready, merged). It runs on the integrated tree once every slice has landed.

`policy explain` (from the simulator):

```
epic (13 goals)  done: merged · limits: rework 2, time 60m, wait 3d
   1  spec               by writer/slice                                                             text
   2  spec-approved      approve owner                  on spec (text)                               decision
   3  split              door split                     on spec-approved (decision)                  receipt
   4  children           observe children-merged        needs split                                  fact     rework writer/slice
   5  code               observe integrated-tree        needs children                               code
   6  tests              run tests                      on code (tree)                               decision rework builder
   …  review, pr, up-to-date, comments, ready-approved, ready, merged as in pr-delivery

slice (8 goals)  done: landed
   1  deps               observe deps-merged                                                         fact
   2  code               by builder                     needs deps                                   code
   3  tests … 7 comments as in pr-delivery
   8  landed             door merge-into-parent         needs review, up-to-date, comments, implied: tree receipt  rework builder
```

**Overlays fall into place.** In `slice`, the `migrations` overlay (it hooks into `ready`) is skipped whole, and it applies to the epic's own PR instead. The `auth` overlay (it hooks into `pr`) applies to every slice and to the epic. Both follow from the targeting rule (call E), with nothing written for fan-out.

## 2. The vocabulary it needs

| Module | Kind | Declares |
|---|---|---|
| `child-of` | trigger | Subject id `<parent>-<slice>`. **The subject's base is `story/<parent>`**, so `on: base`, `open-pr`, `update-branch` and the builder's worktree all read it. The subject ends `abandoned` when its parent ends without merging. |
| `writer/slice` | capability skill | Product: text, the hash of `spec.md` and `slices.json`. Its `end ok` refuses an invalid table (FANOUT §3: ids, dependencies, cycles as written and after resolving replacements, sealed slices unchanged, `replaces` only for an abandoned slice). The problems are listed so the agent can fix them in the same run. |
| `split` | door | Creates a child subject for each sealed slice that has none. Key `<epic>/split/<n>`. Replay finds the children that exist. Product: the table and the children made. |
| `merge-into-parent` | door | `git merge --no-ff` into `story/<parent>`, push, mark the PR merged. On a conflict it aborts and fails with the files. Implied version: the branch tree. |
| `deps-merged` | observation | Pending until every `depends_on` is covered by a landed slice or by a slice that stands for it (`replaces`, transitively). Never fails. **Waits on subjects, not on the world:** no wait limit (§4.6). |
| `children-merged` | observation | Over the latest split's table, excluding replaced slices: holds when all have landed, fails when one is abandoned, pending otherwise. |
| `integrated-tree` | observation | **Product kind: code** (diff and tree of `story/<epic>`), not fact. |

## 3. Where FANOUT §6 and §9 went

| Prototype special case | Now |
|---|---|
| `afterLastRun` skips a planner that ended `waiting` after its seal | **Gone.** The writer ends `ok`, and `spec-approved` is its own goal. |
| A missing `slices.planned`; 2 planner runs without an accepted seal escalate | **Gone.** `writer/slice` can't end `ok` with a bad table; a writer that can't fix it ends `stuck`, which escalates (fixed behaviour). |
| The `split` request, its key, and "an approval after the door's seq requests the same key again" | The `split` door goal. The retry is the general rule in §4.2. |
| `deps.merged` produces nothing; once it holds, plan the implementer | The graph: `code` needs `deps`. |
| `children.merged` and abandoned slices: escalate, then re-plan on approval | `children` fails, and `rework: writer/slice` re-plans. The owner sees the re-plan at `spec-approved` (§5). |
| A merge conflict becomes rework | `up-to-date` is `on: base`: a sibling landing makes it stale, `update-branch` conflicts, and `rework: builder` resolves it. `landed` keeps `rework: builder` as a backstop. |
| The child's `publish.pr` goes into `story/<epic>` | The `child-of` trigger gives the subject its base. |
| The epic's `@tree`: whichever is later, the last slice merge or the epic builder's end | `integrated-tree`: code is read from the branch, whoever moved it. |
| Propagation: `slice.merged` and `slice.abandoned` mirrored into the parent and siblings | **Gone.** Observations read the subjects themselves each tick and write `observed` on change. |
| Mirror repair in reconcile | **Gone,** for the same reason: level-triggered, nothing to repair. |
| Cascade close on an abandoned epic | The `child-of` trigger's end rule. |
| Intake skips merged PRs whose base isn't the config base | **Gone.** No merge intake; `landed` is the door's own receipt. |
| `concurrency` | Runtime config, still not policy. Not in v1. |
| Scripted `<role>@<subject>` addressing, the `git` step | Test harness only. The simulator uses `<capability>@<subject>`. |

FANOUT §6 had seven kernel branches. This port has none. The cost moved into modules (six) and into four sentences in the spec (§4).

## 4. What the port found in v1

Each item has a scenario in the simulator. Items 1 and 2 are bugs that also hit `story`.

1. **`done` must be judged on the goal's own evidence, not transitively.** A slice's merge moves `story/<epic>`, which is its own base. So `up-to-date` goes stale, `landed` stops holding through it, the slice never closes, and it merges again. Scenario `landed-v1-literal` shows the loop. `story` has the same shape: merging the PR moves `main`, which makes `up-to-date` stale, so `ready` and `merged` stop holding. Golden 1 closes only because it writes no `observed base` after `world merge`, and a real forge would move it. **Fix:** a `done` goal that is not off closes the subject when its own evidence holds at the current versions. Holding stays transitive everywhere else.
2. **Approving an escalation has to retry the goal that raised it.** v1 §7.4 says an approval only resets counters and wait clocks. A door that fails with no `rework:` (`split`, `mark-ready`, `label`) still has its failure current, so it escalates again straight away, forever. Scenario `split-fails-v1-literal` shows it. The prototype had a per-door patch ("an approval after the door's seq requests the same key again"). **Fix,** general: approving an escalation raised by a failed goal lapses that failure, as a finished rework run does, and the goal is due again.
3. **The `rework:` load check has to compare product kinds.** In `epic`, `code` is observed. Read as "the rework capability must produce a goal upstream", the check refuses every `rework: builder` in the tail. **Fix:** the rework capability must make the product kind of something upstream (a builder makes code). A skill (`writer/slice`) must match a goal's producer exactly.
4. **`on: base` is per subject.** The trigger declares the base (`main` for an issue, `story/<parent>` for a child). v1 §12 observes the base only in the tick's first step. A sibling can land in the middle of the tick, so settle must re-read the base for subjects whose base is a branch flaiwheel moves itself. Otherwise the next slice merges with a stale view and hits the conflict at the door.
5. **An observation may declare product kind code.** v1 §5 says every observation makes a fact. `integrated-tree` makes code, and the exploration (§3.2) already said so. The spec's table needs a row.
6. **Waits on flaiwheel's own subjects shouldn't count against `limits.wait`.** `deps` and `children` wait on siblings, and each sibling has its own time and rework limits. Under a 3-day wait limit, a long chain would escalate the waiting slices and the epic while work moves normally. The observation module declares it.

## 5. The owner decision that changes

[configurable-policies.md](configurable-policies.md) says that "an abandoned slice escalates the parent". This can't be written in the grammar as it stands: `children` without `rework:` escalates, but approving that escalation has nothing to plan (even with fix 2, the observation would still be failed and would escalate again). A grammar word for "ask before rework" would be the first addition for fan-out's sake.

The port does this instead:
- the owner has already rejected the slice's escalation, and that rejection is what abandons it;
- `children` fails, and the epic's writer re-plans as rework: sealed slices stay as they are, and a replacement names `replaces`;
- the new table changes the spec hash, so the owner is asked at `spec-approved` and sees the actual re-plan before any new slice exists.

Scenario `replace`:

```
$ flaiwheel reject issue-1-s2 escalation
t06 issue-1-s2   ■ subject.closed abandoned
t07 issue-1      👁 observed children-merged · merged s1 · open s3 · abandoned s2
t07 issue-1      ▶ run.planned issue-1-r2 writer/slice for children failed (merged s1 · open s3 · abandoned s2), rework 1 of 2
    | writes spec.md + slices.json (s1, s2b←s1, s3←s2b)
    | $ flaiwheel end ok → refused (exit 3): slices.json has 2 problem(s)
    |     problem: slice s2 was removed: sealed slices stay; add a new slice with replaces: s2
    |     problem: slice s3 was changed: sealed slices are never edited
    | writes spec.md + slices.json (s1, s2←s1, s3←s2, s2b←s1 replaces s2)
    | $ flaiwheel end ok
t07 issue-1      ⏸ waiting spec-approved for owner · spec H2
$ flaiwheel approve issue-1 spec-approved
t09 issue-1      🚪 door.finished split ok · children: s2b
…   s2b lands; s3's deps hold through s2b; s3 lands; the epic reviews its integrated tree
```

Costs:
- **A wasted writer run when the owner only wants to stop.** In scenario `abandon`, the writer ends `stuck` ("needs a new design"), the epic escalates, and the owner rejects. Without that stuck end, the owner has no way to abandon. v1 has no `abandon` command, and rejecting `spec-approved` only sends the writer round again. **Proposed:** `flaiwheel abandon <subject> --note`, an owner entry. `story` needs it too: a bad spec today can only be abandoned through an escalation.
- **The re-plan counts against the epic's rework limit** ("rework 1 of 2"), shared with its review reworks.

## 6. What the simulator doesn't cover

- No real git. Conflicts are modelled as two slices touching the same file after diverging.
- Briefs, crash replay of `split` and `merge-into-parent`, `concurrency`, time and wait limits, comments on slice PRs.
- Cost of observations: `children-merged` and `deps-merged` read sibling state on every tick. That's fine for the local tracker. For a real tracker it is still local journals, so no network.
- One scripted run per subject per tick, synchronous, as in v1 §12.4.

## Next

1. Rule on §4: fixes 1 and 2 belong in v1 now (`story`, `hotfix` and `triage` hit them). Items 3–6 can wait for fan-out, but item 4's "the trigger declares the base" costs nothing to write into v1's trigger interface now.
2. Rule on §5: the re-plan through `spec-approved`, and an owner `abandon` command.
3. When fan-out comes back: these two files, the six modules, and the five scenarios rewritten as v1 goldens from the simulator's traces.
4. The experiment that built this on real git, its scenarios, bugs and the comparison with norn: [fanout-experiment.md](fanout-experiment.md).
