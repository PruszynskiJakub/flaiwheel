# flaiwheel prototype: fan-out

This extends `SPEC.md` with epics sliced into a DAG of child subjects. The decisions behind it are in `docs/wiki/explorations/configurable-policies.md` ("Test case: fan-out"). Where that doc's sketch differs from this file, this file wins. Two differences on purpose: there is no `slices` gate (the spec gate seals the spec and the slices together), and the epic's writer keeps the default role name `planner` (with skill `slice`) so producers stay role names.

Nothing here changes a story or triage journal: every field added below is optional or new, and existing goldens stay byte-identical. Some existing unit and integration assertions do have to change, because they pin today's closed vocabulary, the built-in list or the entry-kind count. §14 lists each one and why. They need the orchestrator's or the owner's ruling before implementation starts. None of them is under `test/golden`.

## 1. Terms and ids

- **Epic**: an issue labelled `flaiwheel` and `epic`, assigned to the owner. Subject id `is-<n>`, as today. Policy `epic`.
- **Slice**: one entry of the epic's slice table. Its id matches `^[a-z][a-z0-9]{0,15}$` and is not `r<digits>` (it would read like a run id in `runs/`, `snapshots/` and `logs/`).
- **Child**: the subject made for a slice. Its id is `<epic>-<slice>`, for example `is-7-s2`, and its runs are `is-7-s2-r1`, and so on. It fits `isValidSubject`, and it can't collide with an issue subject because `is-<digits>` never contains a second dash. Policy `slice`.
- **Story branch**: `story/<epic>`, the epic's own branch, which the slices merge into. Each child works on `story/<child>`.

## 2. Policy files

`src/policies/epic.yaml`:

```yaml
name: epic
match: { labels: [flaiwheel, epic], assignee: $owner }
roles:
  planner:     { template: writer, skill: slice }   # spec.md + slices.json
  implementer: { template: builder }                # rework of the integrated tree, on story/<epic>
  reviewer:    { template: judge }
deliver:
  split:         [slices.planned, spec.sealed]
  publish.pr:    [children.merged, review.done@tree, findings.blocking==0, check.passed@tree(tests)]
  publish.ready: [gate.approved(ready)]
close: { merged: pr.merged }
limits: { rework: 2, run: 60m }
```

`src/policies/slice.yaml`:

```yaml
name: slice
match: { child_of: epic }                            # made by split, never from an issue
deliver:
  publish.pr:    [deps.merged, review.done@tree, findings.blocking==0, check.passed@tree(tests)]
  publish.merge: [review.done@tree, findings.blocking==0, check.passed@tree(tests)]
close: { merged: pr.merged }
limits: { rework: 2, run: 60m }
```

`BUILTINS` becomes `[epic, story, triage, slice]`. Epic comes before story because it is more specific. `slice` never matches an issue.

The schema grows only by these rules:
- `match.child_of: <policy name>`. It can't be combined with `labels`, `unlabelled` or `assignee`, and its matcher is always false for issues. `split` picks the child policy at run time: the first policy in match order (repo policies first) whose `child_of` names the parent's policy. If there is none, the split door fails.
- New door operations under `deliver`:
  - `split`: needs no role of its own.
  - `publish.merge`: `{ needs: [implementer], after: publish.pr }`.
- New conditions: `slices.planned`, `deps.merged` and `children.merged`.
- Build-time checks, each a `PolicyFileError` naming the field:
  - A policy that delivers `split` must list `slices.planned` and `spec.sealed` there.
  - `children.merged` needs `split` to come before it.
  - `deps.merged` and `publish.merge` are allowed only in a `child_of` policy.
  - A `child_of` policy may not list `spec.sealed` or `split`.
- Producer table:
  - `slices.planned`: produced by `planner` (writer).
  - `children.merged`: produced by `planner` (writer), for the re-plan.
  - `deps.merged`: produced by no role (siblings make it true).
- Vocabulary order, for refusals: `spec.sealed, slices.planned, deps.merged, children.merged, check.passed, …` (the rest unchanged).

## 3. Slices: where, format, seal, validation

The planner writes `subjects/<epic>/slices.json` next to `spec.md`. A scripted agent writes it to `$SPEC/slices.json`.

```json
{ "slices": [
  { "id": "s1", "title": "Parser", "criteria": ["(unit) parses x"], "depends_on": [] },
  { "id": "s2b", "title": "Lexer, again", "criteria": ["(unit) …"], "depends_on": ["s1"], "replaces": "s2" }
] }
```

Fields:
- `criteria`: required, with at least one entry.
- `depends_on`: defaults to `[]`.
- `replaces`: optional.
- Unknown keys are invalid (zod, strict).

**Seal.** For a policy that delivers `split`, `flaiwheel record want.seal --gate spec` does three things:
- It stamps `hash` = sha256 of `spec.md`, a NUL byte, and `slices.json`.
- It stamps `slices`, the parsed list.
- It is **quick**: the CLI decides at once and prints the refusal (exit 3) or `waiting for the owner's seal`. The planner can then fix its slices in the same run.

A missing or malformed `slices.json` is a CLI error (exit 1, naming the field), and nothing is journaled. The owner approves the one `spec` gate, which seals `spec.md` and the slices together.

**Validation.** The kernel checks every want.seal of a split policy. A refusal has `rule: slices.planned`, lists every problem (in `missing`), and has `doInstead: ["fix slices.json (sealed slices stay as they are; only add), then flaiwheel record want.seal --gate spec"]`. The problems are sentences, not predicate ids, so the CLI prints them as a count and one line each, and `describeEntry` joins them with `; `:

```
refused: seal: slices.json has 2 problems
  problem: slice s2 was removed: sealed slices stay; put it back as sealed (s2b replaces it)
  problem: slice s3 was changed (depends_on): sealed slices are never edited; keep it as sealed (a dependency on s2 counts its replacement s2b)
do instead:
  fix slices.json (sealed slices stay as they are; only add), then flaiwheel record want.seal --gate spec
or end the run: flaiwheel record end --status waiting
```

Every other refusal (story, triage, a door's) renders as before (`refused: <verb> needs: …`, `missing: <id>`). The possible problems:

- `no slices`; `slice <id>: bad id`; `slice <id>: duplicate id`.
- `slice <a> depends on <b>, which does not exist`; `slice <a> replaces <b>, which does not exist`.
- `cycle: s2 -> s3 -> s2` (a self-dependency is a cycle).
- `slice <a> replaces <b>, which is not abandoned`. This holds for a first plan too: nothing is abandoned yet, so a first plan can't replace anything (§13.6).
- Re-plans only (a sealed table already exists):
  - `slice <id> was removed: sealed slices stay; <advice>` with `<advice>` = `put it back as sealed …`
  - `slice <id> was changed (<field>, …): sealed slices are never edited; <advice>` with `<advice>` = `keep it as sealed …`
  - The advice follows the slice's state, so taking it never leads to a second refusal (a replacement of a slice that is not abandoned is itself refused):
    - abandoned, and nothing (sealed or new) replaces it yet: `… and add a new slice with replaces: <id>`;
    - abandoned, and `<c>` already replaces it: `… (<c> replaces it)`;
    - not abandoned: the advice alone. When the change re-points a dependency `<b>` at a slice `<c>` that stands for it, the line adds `(a dependency on <b> counts its replacement <c>)`: the sealed dependency already counts the replacement (§5), so the slice stays as it was.
  - `slice <b> is already replaced by <c>`
  - `slice <a> depends on <b>, which it replaces (depend on what <b> depended on instead)`
  - `cycle after replacement: s2b -> s3 -> s2b (s3 depends on s2, which s2b replaces)`. The path starts at the replacement an edge resolved into.

A removed slice can also produce `depends on <b>, which does not exist` lines for the slices that depended on it. Every problem is listed.

**The resolved graph.** The cycle check runs twice. First it runs on the `depends_on` edges as written. Then it runs on the resolved graph, where every dependency on a replaced slice points at the replacement that finally stands for it (follow `replaces` until you reach a slice nobody replaces). In the resolved graph, `s2b {depends_on: [s2], replaces: s2}` is a self-cycle, and `s2b -> s3 -> s2` (where s2b replaces s2) is a cycle. Without this check both would pass validation and then deadlock. `deps.merged` for s2b would wait for a `slice.merged` standing for s2, and only s2b's own merge writes one. Meanwhile `children.merged` would see no unreplaced abandoned slice and so wait instead of escalating. The first teaching line above covers a replacement that depends on the slice it replaces, directly. The second covers the transitive case and names the edge that resolved into the cycle. Validating the resolved graph keeps one guarantee true: every slice that is unmerged, unabandoned and unreplaced can be reached once the slices it depends on (as resolved) have merged.

**Sealed table**: the `slices` of the want.seal whose `gate.waiting` (its `cause`) was the one the latest spec approval answered. A re-plan's `slices.json` holds the whole list: the old slices, unchanged, plus the new ones.

## 4. Journal

| kind | author | data | change |
|---|---|---|---|
| `want.seal` | agent | `{ gate, hash, slices?: Slice[] }` | `slices` added. Stamped by the CLI, and only for split policies |
| `subject.started` | runtime | `{ policy, owner, title, issue?, parent?, slice? }` | `issue` becomes optional (a child has no issue). `parent` and `slice` (the full Slice) are set for a child. It is the child journal's first entry, written by the split door |
| `door.requested` / `door.finished` | runtime | door enum gains `split` | `split.create` and `publish.merge` (§7) |
| `slice.merged` | runtime | `{ slice, subject, pr, commit, tree, stands_for: string[] }` | new. `stands_for` lists the slices this one replaces, transitively (`s2c` → `["s2b", "s2"]`) |
| `slice.abandoned` | runtime | `{ slice, subject, why }` | new. `why` is the child's last escalation reason; when the run that raised it ended non-ok with a note, `: <note>` follows (`run is-7-s2-r1 is stuck: <the agent's note>`); then `; owner: <note>` when the rejection carried one |
| `run.stopped` | runtime | `{ run, reason: "time" \| "abandoned" }` | `abandoned` added: the cascade stops a child's live run (§9). It is written with the note `epic <epic> abandoned` |

Where the mirror entries go (§9): `slice.merged` goes to the parent and to every open sibling whose `depends_on` names `slice` or one of `stands_for`. `slice.abandoned` goes to the parent only. Neither is written to a closed subject. Reconcile writes any mirror that is missing (§9, Repair). `describeEntry` lines:
- `slice.merged s1 (is-7-s1, PR #1) at <tree7>`
- `slice.abandoned s2 (is-7-s2)`
- `want.seal spec <h> (3 slices)`
- `subject.started slice "Title" (slice s1 of is-7, depends on: none)`

New fold state:
- `parent`, `slice` (child).
- `slices` (the sealed table), `sealSeq` (the seq of its want.seal), `children` (slice id → subject, from `split.create` results that finished ok).
- `sliceMerged` (id → `{ pr, commit, tree, standsFor, seq }`), `sliceAbandoned` (id → seq).

A `publish.merge` that finishes ok pushes its PR number onto `mergedRefs`, so `pr.merged` holds for the child.

## 5. Predicates

- `slices.planned`: a want.seal carrying `slices` was accepted (answered by a `gate.waiting`). Validation happens before acceptance, so an accepted table is always a valid DAG, in both the written graph and the resolved graph (§3). Once it holds, it stays true. A re-plan's pending seal does not make it false, because the spec gate waiting again makes `spec.sealed` false instead.
- `deps.merged` (child): every `d` in `slice.depends_on` is *covered*: the child's journal has a `slice.merged` whose `slice` is `d` or whose `stands_for` contains `d`. An empty `depends_on` holds at once.
- `children.merged` (epic): every slice in the sealed table is merged, except a slice that another sealed slice replaces. A replaced slice counts through its replacement, which must be merged itself.
- **The epic's `@tree`**: whichever is later in seq:
  - the `tree` of the last `slice.merged` in the epic's journal (the story branch head after the last merge), or
  - the end tree of the last epic implementer run that ended ok after that.

  The kernel and the launcher (reviewer snapshot, policy check) use the same function. In a child, `@tree` means what it means in a story.

Help text:
- `slices.planned`: "write slices.json next to the spec, then flaiwheel record want.seal --gate spec".
- `deps.merged` and `children.merged`: none ("wait: other slices merge first").

## 6. The interpreter's additions (kernel, pure)

- **`afterLastRun`'s "run the last role again" clause** (`freshEscalationApproval && !endedOk(last)`) now skips one more case: a run that ended `waiting` without asking a question, where the run's own `want.seal` got a `gate.waiting`. That is the writer's normal end after a seal (the writer brief says `end --status waiting after want.seal`). It is not a bad end, so an approval must not re-run it. The clause still applies to stopped and crashed runs, to `stuck` ends, and to every other non-ok end.
  - Why it matters: during the whole children phase the epic's last run is its planner, which ended this way. Without the skip, approving an escalation about a failed `split.create` (or a missing child policy) would re-run the planner, and its new `want.seal` would reopen the spec gate, instead of retrying the door.
  - Stories are unaffected. In a story, the run planned after a sealed planner run (the implementer after the approval, the planner after a rejection) is always planned before any escalation can happen, so no story or golden ever reaches this case. No existing test covers it either (the `kernel-story` approval tests all end stuck, stopped or crashed).
- **A missing `slices.planned`** (the epic's first missing condition until a seal with slices is accepted). Seals are quick (§3), so no want.seal is ever pending here, and a seal that was accepted makes the condition hold (a pending spec gate is then `spec.sealed`'s business, and it waits). So when this condition is missing, either no planner run has ended yet or the last one ended without an accepted seal:
  - No planner run yet: plan `planner` with reason `no spec yet`.
  - The last planner run ended without an accepted seal, and its last want.seal was refused: plan `planner` with reason `slices refused: <first problem>`. If it never sealed: reason `no seal yet: write spec.md and slices.json, then flaiwheel record want.seal --gate spec`.
  - When 2 planner runs in a row (counted with `streak` since the last escalation approval) have ended without an accepted seal, escalate instead: `escalation: planner ended 2 runs without an accepted seal (<last refusal's first problem, or "no want.seal">)`. An approval resets the streak, so the next tick plans the planner again under the rules above. Stuck, stopped and crashed planner runs go through `afterLastRun` as today.
  - Story's `specProducer` stays as it is. This bullet belongs to policies that deliver `split`.
- **The `split` request**: a door `split.create`:
  - key `split:<epic>:<sealSeq>`
  - params `{ branch: "story/<epic>", slices: [Slice…] }`, carrying only the sealed slices with no child yet
  - delivered when every sealed id has a child
  - If the door finished without its effect (no child policy, a git error), escalate with `split failed: <doorFailure>`, unless an escalation approval came after that door's seq. In that case, request the same key again. This is the pattern `checkProducer` uses for the policy check. Thanks to the `afterLastRun` skip above, the approval reaches this point rather than re-running the planner.
- **A missing `deps.merged`**: produces nothing (the child waits). Once it holds and there is no tree, the implementer is planned with reason `deps merged: s1, s2`, or `no dependencies`.
- **A missing `children.merged`**: let `X` be the unreplaced slices that are abandoned.
  - `X` is empty: wait.
  - The escalation is pending: wait. Rejected: `afterLastRun` closes the epic `abandoned`.
  - An escalation was approved after the latest `slice.abandoned`, and no run has been planned since: plan `planner` with reason `re-plan: slice s2 (is-7-s2) abandoned; blocked: s3; add slices, a replacement declares replaces: s2`. Usually the last epic run is the planner, which ended `waiting` after its accepted seal, and the skip above already lets the approval through. The last run can end some other non-ok way, for example an earlier re-plan that ended `waiting` without sealing. `afterLastRun`'s "run the last role again" clause also gives way in that case, so the approval always plans the re-plan with this reason and its Rework brief.
  - A re-plan run that ends without an accepted seal: the approval was used up by the planned run, so the rule above lands on "otherwise" and escalates again. The notify text adds `(re-plan <run> ended without an accepted seal)`.
  - Otherwise: `gate_wait escalation` plus `notify "escalation: slice s2 (is-7-s2) abandoned; blocked: s3 (is-7-s3). Approve to re-plan (add slices; replaces: s2), reject to abandon the epic."`. "Blocked" lists the unmerged transitive dependents, or `none`. Several dead slices are joined with `, ` in both places (`slice s1 (is-7-s1), slice s4 (is-7-s4) abandoned`, `replaces: s1, s4`). The re-plan note goes right after the blocked list: `blocked: s3 (is-7-s3) (re-plan is-7-r2 ended without an accepted seal). Approve …`.
- **A conflict becomes rework.** Take the last `publish.merge` attempt at the current tree:
  - Unfinished: wait.
  - Finished with `refused.rule == "merge conflict"`: `reworkOrEscalate("merge into story/<epic> conflicts (<files>): merge story/<epic> into your branch and resolve")`. This counts against the slice's rework limit. After the rework, the new tree is reviewed and checked again (the `publish.merge` conditions), then merged under a new key.
  - Any other failure: escalate with the error. An approval after the door's seq requests the same key again, as for `split.create` above. A child's last run is its reviewer, which ended ok, so `afterLastRun` does not intercept the approval.
- **Child `publish.pr`**: params gain `into: "story/<epic>"`. The body is `Slice <id> of #<n> (<epic>). Merges into story/<epic>.`, with no `Closes`. The title is the slice title.

## 7. Doors

Every effect is keyed and checked before it is redone (SPEC §7).

- **`split.create`** (in the epic's subject).
  - Effects:
    1. Ensure `worktrees/<epic>` on `story/<epic>`: the same effect as `workspace.open`, cut from `<remote>/<base>` if the branch is absent. It normally exists already from the planner's launch.
    2. Push `story/<epic>` (no force).
    3. For each slice without a child journal holding `subject.started`: write `subjects/<child>/spec.md` from the slice, then the child's `subject.started`. The spec.md has a `# Slice <id>: <title>` heading, says "part of epic <epic>, sealed with it at <hash7>", gives the epic spec's path, `depends on: …`, and numbered criteria.
    4. Seed the child with a `slice.merged` copy for each of its dependencies that is already covered.
  - Result: `{ branch, commit, children: [{ slice, subject }] }`.
  - Replay: lookup succeeds only when the branch exists, every child's `subject.started` exists, and every child holds its seed copies (one `slice.merged` per dependency covered in the epic's journal at lookup time). Otherwise `run` creates only what is missing: it writes no second `subject.started` and no second copy of a seed. A crash between a child's `subject.started` and its seeding (`FLAIWHEEL_FAULT=split.create.after_effect` lands after all four steps, so only a real crash hits this window) is finished by the replay. The mirror repair in §9 covers it too.
  - The child policy comes from the runtime's policy set (`DoorContext.policies`, the built-ins when absent). If there is none, the door fails before any effect.
  - Replay lookup also requires the remote `story/<epic>` to be at the local head, so a crash between steps 1 and 2 is finished by the replay.
  - Failures: there is no child policy, or a git error.
- **`publish.pr`** for a child: the wall diff is `story/<epic>...story/<child>` (the local story branch, where the merges happen; no fetch). The forge PR records `base: "story/<epic>"` (`PrSchema` gains an optional `base`; absent means config `base`). The door checks that `into` is `story/<parent>` of the subject's own `subject.started` and that the branch exists; otherwise it fails with the reason. A story's PR is unchanged (no `base`).
- **`publish.merge`** (in the child's subject).
  - Key: `merge:<child>:<tree>`.
  - Params: `{ number, branch: "story/<child>", into: "story/<epic>", tree }`.
  - Effects, each skipped when already done:
    1. In `worktrees/<epic>`, which must be clean and on `story/<epic>` (made with the `workspace.open` effect if absent), run `git merge --no-ff -m "Merge slice <id>: <title> (#<n>)" <commit with tree>`. The commit is resolved on `story/<child>`. The step is skipped if that commit is already an ancestor of `story/<epic>`.
    2. Push `story/<child>` (no force), unless the remote branch already contains the commit.
    3. Push `story/<epic>` (no force), unless the remote is at the local head.
    4. Mark the forge PR merged.
  - The merge comes first (part 2's order; an earlier draft pushed `story/<child>` first) so that a conflict changes nothing at all, the remote included.
  - The PR `number` must be the child's own (`pr:<child>`); otherwise the door fails.
  - Result: `{ number, commit, tree }`, the commit and tree of the story head.
  - Conflict: `git merge --abort`, then `ok: false, effect: false` with refusal `{ rule: "merge conflict", missing: ["conflict: <file>", …], doInstead: ["git merge story/<epic> in your worktree, resolve, commit, ask for the check again"] }`.
  - Replay: lookup succeeds only when steps 1–4 all hold. Otherwise `run` finishes the missing steps.
  - Other failures: the epic worktree is dirty or not on `story/<epic>`, a merge fails without conflicted files (it is aborted too), or a push is rejected.
  - The code is `src/doors/merge.ts`, registered as `publish.merge`.

## 8. Branches and worktrees

| Subject | Branch | Worktree | Cut from |
|---|---|---|---|
| epic | `story/<epic>` | `worktrees/<epic>` (planner, implementer, and every slice merge) | `<remote>/<base>`, at the planner's launch |
| child | `story/<child>` | `worktrees/<child>` | `refs/heads/story/<epic>` **at the child's first launch**: `workspace.open` params `{ from: "story/<epic>" }`. The first launch is its implementer, planned only after `deps.merged`, so the branch has every dependency in it |

Reviewer snapshots and policy checks resolve the tree's commit on the subject's own branch, as today. Because the merges happen in the epic's worktree, its HEAD is always the story head, and the epic's implementer reworks there.

## 9. Runtime

- **Propagation.** After a child's `subject.closed` is written, the runtime appends `slice.merged` (reason `merged`, with data from its last `publish.merge` that finished ok) or `slice.abandoned` (any other reason) to the targets in §4. Each mirror entry is idempotent per (target, slice). The code is `propagate` in `src/runtime/fanout.ts`, called by `executeActions` right after it writes a child's `close`. `slice.abandoned.why` is the text of the child's last `notify "escalation: …"` (without the prefix); then, when the last run started before that escalation ended non-ok with a note (a `stuck` end, say), `: <that note>`, so the re-plan brief says what blocked the slice; then `; owner: <note>` when the rejection carried a note. Example: `run is-7-s2-r1 is stuck: the b step needs a library we do not have; owner: drop it, re-plan instead`. A tick prints the mirrors right after the child's own entries (the launch loop flushes every subject after settling one).
- **Cascade.** Executing `close` for an epic with reason `abandoned` also closes each open child: if a child has a live run, the runtime stops it (`harness.stop`, then `run.stopped { reason: "abandoned" }`, both with the note below), and then writes `subject.closed { reason: "abandoned" }` with the note `epic <epic> abandoned`. This sends no propagation, because the parent is closed. The code is `cascadeClose` in `src/runtime/fanout.ts`; it closes each child the way reconcile's step 3 below does.
- **Repair (reconcile).** Every mirror and every cascade close can be derived from journals, so reconcile re-derives whatever is missing instead of trusting that the writer finished. Reconcile already visits every subject, open or closed, before any decide pass. For a child subject (one with `parent` in `subject.started`) it does three things, each idempotent:
  1. The child is closed and the parent or a target sibling lacks its mirror: append the missing `slice.merged` or `slice.abandoned` (the propagation above, repeated).
  2. The child is open: for each `d` in its `depends_on` that the parent's `sliceMerged` covers (directly or through `stands_for`) and the child's journal does not, append the copy. This heals both a crash during split's seeding and a sibling that closed before this child existed.
  3. The child is open and its parent is closed `abandoned`: close it as the cascade does.

  Because reconcile runs before the decide pass, a child left open by a crash in the middle of a cascade is closed before it can plan, launch or `publish.merge` again. Story and triage subjects have no `parent`, so for them reconcile does nothing new.

  The code is `repairChild` in `src/runtime/fanout.ts`, called by `reconcileSubject` right after it replays unfinished doors. Step 1 is `propagate` again; step 3 runs before step 2 (a child about to close needs no seeds); step 2 reuses split's `seedsFor` and `missingSeeds`. In a run without a crash every mirror is already there, so the repair writes nothing and no golden changes. `test/integration/fanout-publish.test.ts` ("repair") writes each crash state into the journals (a child's close without its mirrors, merged and abandoned; a missing seed; a cascade cut off after one child, with a live run in the next) and shows reconcile, or the next tick, heals it once.
- **Intake.** A merged forge PR whose `base` is not config `base` is skipped: its merge is the door's own receipt. The epic's final PR is merged by the world, as today.
- **Order.** Subjects are processed and launched in `journal.subjects()` order: sorted, so the epic comes before its children and `s2 < s2b < s3`. A sibling unblocked by a merge is planned at the next decide pass (in practice, the next tick).
- **Concurrency.** `flaiwheel.json` may set `"concurrency": N` (a positive integer), the most live runs across all subjects. While N are live, a tick launches no new run (the launch loop in `src/runtime/tick.ts` stops). When the key is absent, behaviour is today's: every subject with a planned run launches in the tick. The scripted harness is synchronous whatever N is, so in the goldens no run is live when the next launches. This is never a policy field. Tests: `test/unit/schema-config.test.ts` (existing configs parse unchanged), `test/integration/tick-concurrency.test.ts` (a cap of 1 with one detached run live launches nothing; no key, or a cap of 2, launches the other subject).

## 10. Briefs

These additions are on top of SPEC §11. All of them are built from journals and files by the runtime.

- **Epic planner** (skill `slice`):
  - Job: write the spec and `slices.json`, change no code, then `want.seal`, then end `waiting`. That end is not a bad end, so an escalation approval does not re-run it (§6).
  - Gives the slices.json format and three rules:
    - a slice is one PR into `story/<epic>`;
    - `depends_on` names the slices whose merged change it builds on;
    - slices that touch the same lines must depend on each other, or they conflict.
  - On a re-plan, the Rework section names each abandoned slice with its `why` and its blocked dependents. Where things stand lists the sealed table with a status per slice (merged #n, running, waiting for …, abandoned, replaced by …). The brief says: keep every sealed slice byte-for-byte, add only, and give a replacement `replaces: <id>`.
- **Child implementer**:
  - Job: make slice `<id>` true on `story/<child>`, cut from `story/<epic>` at `<sha7>`, which has `<deps>` merged.
  - The PR goes into `story/<epic>`, not `<base>`. It merges after review and check, with no owner gate.
  - Files: the child spec (`sealed with epic <epic> at <h>`) and the epic spec, for context.
  - Lists the sibling slices with their status. Rule: do only this slice. If it needs an unmerged sibling's change, end `stuck` naming it.
  - On a conflict rework, the first steps are:
    1. `git merge story/<epic>` (it moved: `<slices merged since you started>`).
    2. Resolve, keeping both slices' intent.
    3. Commit, then `want.check`.
- **Child reviewer**:
  - Judge only the slice's criteria. The diff is `git diff <merge-base story/<epic> HEAD> HEAD`.
  - Changes outside the slice are findings. A change the slice needed from an undeclared dependency is a finding naming that slice.
  - After a conflict rework, check that the resolution keeps what `story/<epic>` had.
- **Epic reviewer**:
  - Judge the integrated tree (`story/<epic>` at `<tree7>`, slices merged: list with PR numbers) against the epic spec as a whole. The diff is `git diff <base sha> HEAD`.
  - Each slice was already reviewed alone, so look for what shows only together: an epic criterion unmet, slices that disagree, duplication across slices.
  - Findings are fixed by the epic's implementer on `story/<epic>`.
- **Built in part 2** (`src/runtime/brief.ts`, inputs from `fanoutBrief` in `src/runtime/fanout.ts`):
  - A slice's `base:` line and its reviewer's `git diff --stat <sha> HEAD` use `story/<epic>` and the merge-base with it, so the diff is the slice alone. The epic's use config `base`, so its reviewer's diff is every slice together.
  - Child implementer and reviewer briefs list the slice's criteria inline, under `Slice <id> criteria:`, as well as the slice spec path. Files has `slice spec`, `epic spec` and `branch` lines.
  - "Where things stand" ends with the sealed table, one status per slice: `merged #n`, `replaced by <id>`, `abandoned`, `not split yet`, `running (<role>)`, `waiting for <deps>`, `PR #n open`, `in progress`, `ready to start`, or `this slice`.
  - The conflict rework is recognised from the journal (the last `publish.merge` was refused `merge conflict`, and no implementer run ended ok since). "It moved" lists the merged slices whose merge commit is not in the child's HEAD, as `s1 (#1)`.
  - The epic planner brief (skill `slice`) has the slices.json format and the three rules. A re-plan's Rework lines read `- slice s2 (is-7-s2) abandoned: <why>; blocked: s3`. An epic's heading starts `Epic <subject>:`.
  - Story and triage briefs are unchanged byte for byte (goldens print them through `read brief`).
- Every child brief's heading reads `Slice is-7-s2: <title> (slice s2 of epic is-7, policy slice)`.

## 11. Scripted agents

- **Addressing.** Keys in `agents.json` may be `<role>@<subject>` (for example `implementer@is-1-s2`, `planner@is-1`) as well as `<role>`.
  - A run first looks for its addressed key. If it exists, the run plays script k, where k is the number of other started runs of that role in that subject.
  - Otherwise it plays from the `<role>` queue, where k is the number of other started runs of that role in subjects that have no `<role>@<subject>` key.

  Without addressed keys, this is exactly today's count.
- **New step** `{ "git": ["merge", "--no-edit", "story/is-1"] }`: runs git in the run's cwd, prints `$ git …` and the output, and continues even if git exits non-zero. A conflicted merge followed by `write` and `commit` concludes the merge. Built in part 2 (the conflict integration test needs it). Addressed keys are left to part 3.

## 12. Golden scenarios

Common setup:
- Issue #1 `labels: [flaiwheel, epic], assignee: you`.
- `files` adds `ok.txt: "ok\n"`, so the default tests pass at every slice.
- `planner@is-1` writes `$SPEC` and `$SPEC/slices.json`, then `want.seal`, then `end waiting`.
- Children and the epic reviewer use addressed keys.
- "tick ×n" means: run ticks until the phase's state is reached. The n is fixed when the scenario is recorded. A "tick ×n" phase always ends where the scenario waits on the owner or the world (a gate or escalation is waiting, or a PR waits for its merge), so its last tick prints `nothing to do`. There is no idle tick between the last slice merging and the epic's review: the epic plans its reviewer on the very next tick. So "children merge" and "epic review" form one phase, which ends at the ready gate.
- **Cross-subject lag.** A tick decides each open subject once, in `journal.subjects()` order (`is-1` before `is-1-s2`). The launch loop decides again only for subjects that launched a run. So an entry mirrored into the epic during a child's turn (for example `slice.abandoned` when the child closes) is acted on at the next tick. After the owner rejects a child's escalation, the script therefore has "tick ×2": the first tick closes the child and mirrors `slice.abandoned`, and the second tick makes the epic escalate. Only after that does the epic's escalation gate wait, so an owner step on `is-1` before it would be refused with exit 3.
- Slice PRs are numbered in the order they open, and the epic PR comes last.
- Each scenario adds direct assertions in `assertions.ts`.

1. **fanout-chain**: `s1 → s2 → s3`. Each slice extends `chain.txt` ("one", then "one\ntwo", then "one\ntwo\nthree"), so each must start on its dependency's merge.
   - Steps: tick (planner; the spec gate waits) · owner approves `spec` · tick ×n (split; then s1, s2 and s3 each implement, review, check, open a PR into `story/is-1` and merge; then the epic reviews and checks the story head, opens PR #4, and the ready gate waits) · owner approves `ready` · tick · merge 4 · tick.
   - Asserts:
     - 4 PRs: 1–3 with base `story/is-1` and merged; 4 with base `main`.
     - Each child's first implementer `run.started.tree` equals the tree of its dependency's `slice.merged`.
     - The epic reviewer's snapshot tree is the last `slice.merged` tree.
     - Every subject is closed `merged`.
2. **fanout-diamond**: `s1`; then `s2` and `s3` (both on `s1`, different files); then `s4` (on `s2` and `s3`). Same shape of steps.
   - Asserts:
     - s2 and s3 are both planned after s1's merge and before either merges.
     - s4's journal has `slice.merged` for s2 and for s3 before its first `run.planned`.
     - s4 starts at the later merge's tree.
     - 5 PRs.
3. **fanout-conflict**: `s1` writes `shared.txt` "base"; `s2` and `s3` (both on `s1`) each rewrite that same line. Both implement in the same tick, cut from the s1 head. s2 merges, and s3's `publish.merge` is refused (`merge conflict`). s3's rework (`implementer@is-1-s3` run 2) does `git merge`, writes "s2\ns3", commits, checks, ends ok. Then s3 is re-reviewed, re-checked, and merged under a second key.
   - Asserts:
     - s3's rework count is 1, with exactly one refused `merge conflict`.
     - `story/is-1:shared.txt` is "s2\ns3".
     - The epic merged.
4. **fanout-replace**: `s1`; `s2` on `s1`; `s3` on `s2`. s1 merges. s2's implementer ends `stuck`.
   - Steps:
     - Tick (planner) · owner approves `spec` · tick ×n: split; s1 merges (PR #1); s2's implementer ends `stuck` and s2's escalation waits; s3 waits on `deps.merged`.
     - Owner rejects `escalation` on `is-1-s2`. Tick ×2: the first closes s2 `abandoned` and mirrors `slice.abandoned s2` into `is-1`; the second makes the epic escalate, naming s2 and blocked s3.
     - Owner approves `escalation` on `is-1`. Tick: the planner re-plans (run 2); its brief's Rework line carries s2's `why` with the stuck run's note. Its first re-seal drops s2 and re-points s3 at s2b, and is refused with three problems (s2 removed: put it back, s2b replaces it; s3 changed: keep it as sealed, its dependency on s2 counts s2b). It takes that advice: the sealed table unchanged plus `s2b {depends_on: [s1], replaces: s2}`, then `want.seal` (the spec gate waits), and ends `waiting`.
     - Owner approves `spec`. Tick ×n: split creates only `is-1-s2b`, seeded with `slice.merged s1`. s2b merges (PR #2), and `is-1-s3` gets `slice.merged s2b stands_for [s2]`. s3 runs and merges (PR #3). The epic reviews, opens PR #4, and the ready gate waits.
     - Owner approves `ready` · tick · merge 4 · tick.
   - Asserts:
     - `slice.abandoned.why` has the stuck note, and the re-plan brief prints it.
     - The refused re-seal's problems, exactly; the next seal is accepted.
     - The second split's `children` holds only s2b.
     - s2 has no PR.
     - `children.merged` held without s2 merging.
     - The epic closed `merged`.
5. **fanout-abandon**: `s1` and `s2` independent; `s3` on both. s1's implementer ends `stuck`, and s2 merges meanwhile.
   - Steps:
     - Tick (planner) · owner approves `spec` · tick ×n: split; s2 merges (PR #1); s1's escalation waits; s3 waits on `deps.merged`.
     - Owner rejects `escalation` on `is-1-s1`. Tick ×2: s1 closes `abandoned`, then the epic escalates (s1, blocked s3).
     - Owner rejects `escalation` on `is-1`. Tick: the epic closes `abandoned`, and s3 (still open, never planned) closes `abandoned` with its note.
   - Asserts:
     - No PR has base `main`.
     - `main` is unchanged on the remote.
     - Every subject is closed, and NOTIFY.md contains `Nothing needs you.` (`renderNotify` writes that line when nothing waits, as `assertions.ts` already checks for stories).

## 13. Open choices made here

1. **Child id.** `<epic>-<slice>`, with slice ids restricted (no `r<digits>`).
2. **Slices file.** `slices.json` next to the spec, rewritten whole on a re-plan. The seal hash covers both files.
3. **Cross-subject facts.** They are mirrored into journals (`slice.merged`, `slice.abandoned`, and the child's `subject.started`), so `decide` keeps its signature and reads one journal. The alternative was passing the parent's journal to a child's `decide`.
4. **Where merges happen.** In the epic's worktree, so its HEAD is the story head and the epic implementer reworks in place. Merge commits are `--no-ff`.
5. **Conflicts.** A conflict is a door refusal (`rule: merge conflict`), so the brief's "refused since the last run" lines carry the files.
6. **`replaces`.** It may name only an abandoned slice that isn't replaced yet. Chains go through `stands_for`. Cycles are refused in the graph as written and in the resolved graph (§3), so a replacement can never wait on the slice it replaces.
7. **Quick seal.** `want.seal` is quick only for split policies, so the planner sees a slices refusal inside its run. Story stays as it is.
8. **Re-plan approval.** The approval plans the planner whatever the last run's end. A re-plan run that ends without an accepted seal makes the epic escalate again.
9. **`publish.merge` conditions.** It repeats the three `@tree` conditions (rather than a `pr.open` predicate), so a reworked tree is reviewed and checked before it merges.
10. **Cascade.** Children closed by the cascade get reason `abandoned`, and a live run is stopped first. Their open forge PRs are left alone (the local forge has no close). Reconcile repeats the cascade, so a crash in the middle of it heals (§9).
11. **Intake.** It skips merged PRs whose `base` isn't the config base, which needs an optional `base` on `PrSchema`.
12. **Failures.** A non-conflict merge failure, or a failed split, escalates. An approval after the door's seq requests the same key again. For the epic, this only works because `afterLastRun` skips a run that ended `waiting` after an accepted seal (§6). The other options were to have the epic planner end `ok` (rejected: the writer brief says `end --status waiting after want.seal`, and a real agent follows the brief) or to add a door-failure special case to `afterLastRun` (rejected: it would need the kernel to know what raised the escalation).
13. **Golden harness.** Scripted addressing is `<role>@<subject>`, plus a `git` step so a scripted agent can resolve a real conflict.
14. **Concurrency.** The key is `concurrency` in `flaiwheel.json`. Absent means unlimited, which is today's behaviour. It is optional with no zod default, so `parseConfig` output for existing configs is unchanged (`schema-config.test.ts` compares it with `toEqual`).
15. **Planner without a seal.** For split policies only: 2 planner runs in a row without an accepted seal escalate (§6). Story's `specProducer` is untouched.
16. **Mirror repair.** Reconcile re-derives every missing mirror (parent mirrors, sibling mirrors, a child's seed copies) and every missing cascade close from the journals (`repairChild`, §9). Split's replay lookup also requires the seeds.
17. **Teaching refusals for slices.** The advice in a removed or changed line depends on the slice's state (§3), so following it is always accepted. The CLI prints slice problems as `problem:` lines under a count, not as `missing:` predicates.

## 14. Existing test assertions that change (ruling needed)

Status: part 1 (journal and kernel) applied every change in the table below exactly as proposed, because the owner-decided vocabulary can't be built otherwise. No other existing assertion changed.

The task says every existing test keeps its expectations. These assertions cannot, because they pin today's closed vocabulary, the built-in list, or the entry-kind count. Each change below is forced by an owner-decided item, or by a choice made in this file (marked). They must be ruled on by the orchestrator or the owner before implementation starts, and not changed silently. None of them is under `test/golden`, and every golden stays byte-identical.

| Test | Assertion today | Forced by | Proposed change |
|---|---|---|---|
| `test/integration/policies-repo.test.ts:32, 57` | built-ins are `["story", "triage"]` | owner: built-in `epic`, tried before `story`, and built-in `slice` | `["epic", "story", "triage", "slice"]` |
| `test/integration/policies-repo.test.ts:43` | `["urgent", "mine", "story", "triage"]` | same | `["urgent", "mine", "epic", "story", "triage", "slice"]`. Repo policies still come first, and the `policyFor` lines 45–49 keep their expectations |
| `test/integration/policies-repo.test.ts:68, 77` | `["same" \| "good", "story", "triage"]` | same | the built-ins part becomes `"epic", "story", "triage", "slice"` |
| `test/unit/policies.test.ts:151` | `match: { child_of: "epic" }` throws `match: unknown field "child_of"` | owner: `match: child_of` | keep the case's intent (an unknown match field names the file and field) with another field, e.g. `{ milestone: "v1" }` → `match: unknown field "milestone"` |
| `test/unit/policies.test.ts:182` | `publish.merge` throws `unknown door operation "publish.merge"` | owner: the `publish.merge` door | use another unknown operation, e.g. `publish.squash`. In that non-`child_of` policy, `publish.merge` would now fail with `publish.merge is allowed only in a child_of policy` |
| `test/unit/policies.test.ts:227` | `close: children.merged` throws `unknown condition "children.merged"` | owner: the `children.merged` condition | use another unknown name, e.g. `implemented`. `children.merged` there would now fail with the build check `children.merged needs split listed before it` |
| `test/unit/schema-entries.test.ts:20–46, 61` | `SAMPLES` covers every kind; `ENTRY_KINDS` has length 26 | this file's choice: two new entry kinds (§4, §13.3) | add samples for `slice.merged` and `slice.abandoned` and expect length 28. `SAMPLES` is `Record<EntryKind, …>`, so `tsc` fails without them. The author-table test (line 110) keeps its expectation: both kinds are runtime-authored |

Checked and unaffected:
- `test/unit/policies.test.ts:104`: it loops over `story` and `triage` only. `epic.yaml` has a `roles:` block, so the test's title ("the built-ins carry no roles block") no longer describes every built-in, but its assertions hold.
- `test/unit/policies.test.ts:186` (`unknown gate "slices"`) still holds, because there is no slices gate.
- `test/unit/kernel-triage.test.ts:82–85`: no issue there has the `epic` label, so `story` and `triage` still win.
- `test/unit/kernel-story.test.ts` approval tests: their last runs end stuck, stopped or crashed, so the §6 skip does not apply.
- `test/unit/schema-config.test.ts`: `concurrency` must be optional with no default (§13.14). The `git` step and `<role>@<subject>` keys fit `AgentsSchema` as it is (string keys), plus one new step type.

If the ruling is to keep these assertions literally, the only way is to change the owner's decisions (no built-in epic or slice, no new YAML vocabulary), which this file may not re-decide.
