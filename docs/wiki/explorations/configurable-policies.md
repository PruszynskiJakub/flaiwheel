# Configurable policies

Status: code step 1 built (core schema, story and triage as YAML, repo policies in `.flaiwheel/policies/`). Fan-out built (`src/policies/epic.yaml`, `slice.yaml`; the contract is `docs/prototype/FANOUT.md`). Always-on is not built.

**Superseded as the floor by [goal-policies.md](goal-policies.md)** (proposed): explicit `goals:` replace `deliver:` lists and the producer table, roles become capabilities staffed by a crew, and the always-on syntax below is rewritten there. This doc still describes the built code, and its decisions below still hold. Its rule for growing the schema conflicts with goal-policies and awaits a ruling.

Decided:
- Repos can write their own policies (not only pick flaiwheel's).
- The schema is tested against flaiwheel's own policies only: story, triage, fan-out, and the always-on ones (learning, simplification, bug hunting).
- Fan-out: slice PRs merge into the epic's story branch; an abandoned slice escalates the parent; re-planning only adds slices.

An earlier draft tested it against a paper port of norn's eight workflows. That made norn's needs into requirements (light paths, base-update passes, CI waits, release prep, chained rounds), so it was removed. It's in git history at `3526311`.

## Question

Today a policy is TypeScript (`src/policies/story.ts`, `triage.ts`). How should a policy become a YAML file a repo can write, without turning back into a step graph?

## Rule for growing the schema

A field, predicate or door gets in only when a flaiwheel policy we want can't be written without it. The vocabulary (predicates, doors, role templates) is closed and lives in code. YAML combines it but never extends it.

## The model: derived from the doors

A policy lists what each door needs, in the order the work should go. Code knows who produces each condition (the producer table). Each tick, the kernel finds the first door not yet passed, takes its first missing condition and plans that condition's producer. There's no step list, no stored position and no route. The doors check their own conditions on every request, so a wrong order can stall work but never publish early.

```yaml
name: story
match: { labels: [flaiwheel], assignee: $owner }
deliver:
  publish.pr:    [spec.sealed, review.done@tree, findings.blocking==0, check.passed@tree(tests)]
  publish.ready: [gate.approved(ready)]
close: { merged: pr.merged }
limits: { rework: 2, run: 60m }
```

```yaml
name: triage
match: { unlabelled: true }
deliver: { publish.label: [outcome.recorded] }
close: { triaged: label.applied }
limits: { rework: 0, run: 30m }
```

These are the shipped files (`src/policies/story.yaml`, `triage.yaml`, code step 1). A condition bound to `@tree` with no implementer tree yet plans the implementer, so `implemented` isn't needed. Without `roles:`, a policy gets only the default roles its conditions and doors need. Refusals list missing conditions in a fixed vocabulary order, whatever the working order.

The parts:
- **`match`**: which issues start a subject.
- **`roles`** (optional): a role is a template plus a skill. The templates are:
  - `writer`: writes the spec only.
  - `builder`: writes the worktree.
  - `judge`: read-only, in a snapshot.
  - `decider`: read-only; records one outcome.

  Permissions come from the template, never from YAML. The defaults `planner`, `implementer`, `reviewer` and `triager` mean most policies need no `roles:` at all. A policy can rename one or point it at another skill: `reviewer: { template: judge, skill: review-security }`.
- **`deliver`**: door operation → its conditions, in working order.
- **`close`**: name → the condition that closes the subject.
- **`limits`**: rework rounds and run time only (see `decisions/limits-rework-and-time-only.md`).

These stay in the kernel, the same for every policy:
- what happens after a run ends badly: crash retry, stuck or stopped runs escalate, a question waits for its answer
- the escalation gate
- tree binding: `@tree` means the tree of the last implementer run that ended ok (in a policy that delivers `split`, the integration tree; see fan-out below)

Two choices, held until a policy proves otherwise:
- **Conditions are AND lists.** No `any:` or `not:` yet.
- **A role's method is a skill name.** There's no free-text instruction field in YAML. The brief, built by code, carries the context, and the skill carries the method.

Rejected alternatives:
- **An ordered goal list beside the doors:** it states the same conditions twice.
- **One built-in policy with switches:** it can't hold repo-written policies.
- **TypeScript policies in the repo:** client code would run inside the kernel.
- **An orchestrating agent that decides the next step:** the outer loop must stay deterministic.

## Test case: fan-out (a story sliced into a DAG)

A big story is split into slices with dependencies. Independent slices run in parallel, and a slice starts only when the slices it depends on are in. Built; `docs/prototype/FANOUT.md` has the detail (journal, kernel, doors, briefs, goldens) and wins where this section is shorter.

Owner decisions (2026-12-04):
- **Integration.** Each slice opens its own PR into the epic's story branch. One final PR takes the story branch to the base.
- **A failed slice.** An abandoned slice makes the parent escalate, naming the slice.
- **Re-planning.** The planner may add slices after the split, adding only, through the spec gate again (there is no separate slices gate).
- **No per-slice human gate.** A slice merges into the story branch once its review and check pass. The owner's only gate is the epic's final PR.

```yaml
name: epic
match: { labels: [flaiwheel, epic], assignee: $owner }   # tried before story: more specific
roles:
  planner:     { template: writer, skill: slice }   # spec.md + slices.json: id, title, criteria, depends_on, replaces?
  implementer: { template: builder }                # rework of the integrated tree, on story/<epic>
  reviewer:    { template: judge }
deliver:
  split:         [slices.planned, spec.sealed]      # the story branch and one child subject per new slice
  publish.pr:    [children.merged, review.done@tree, findings.blocking==0, check.passed@tree(tests)]   # story branch -> base
  publish.ready: [gate.approved(ready)]             # the one human gate before the base changes
close: { merged: pr.merged }
limits: { rework: 2, run: 60m }
```

The writer keeps the default role name `planner` (with skill `slice`) so producers stay role names. There is no `gate.approved(slices)`: the spec gate seals the spec and the slices together. In the epic, `@tree` is the integration tree: the story head after the last slice merge (the `tree` of the last `slice.merged`), or the tree of a later epic implementer run that ended ok. So the epic's check and review judge every slice together, and its rework happens on `story/<epic>`.

```yaml
name: slice
match: { child_of: epic }                           # created by `split`, never from an issue
deliver:
  publish.pr:    [deps.merged, review.done@tree, findings.blocking==0, check.passed@tree(tests)]   # into story/<epic>
  publish.merge: [review.done@tree, findings.blocking==0, check.passed@tree(tests)]                 # into story/<epic>, under a receipt
close: { merged: pr.merged }
limits: { rework: 2, run: 60m }
```

No `implemented`: a condition bound to `@tree` with no implementer tree yet plans the implementer, as in story. `publish.merge` repeats the three `@tree` conditions (rather than `pr.open`), so a tree reworked after a merge conflict is reviewed and checked again before it merges.

### The flow

1. The planner writes `spec.md` and `slices.json` next to it, then `want.seal --gate spec`. For a policy that delivers `split` the seal is quick: the CLI decides at once, so a refused table is fixed in the same run.
2. `slices.planned` checks, in code, that the slices form a valid DAG: no cycles (as written, and again with every dependency on a replaced slice pointing at its replacement), and every dependency and replacement exists.
3. The owner approves the one spec gate, which seals `spec.md` and `slices.json` together: the seal's hash covers both files, and the slices are journaled on the `want.seal`, so the kernel reads them from the journal, not from files.
4. The `split` door creates `story/<epic>` from the base and one child subject per slice, keyed by slice id, so replay creates nothing twice.
5. **Each child waits for `deps.merged`,** meaning every slice it depends on is merged into the story branch. Only then is its implementer planned, and its worktree branches from the story branch's current head. So a slice always starts on top of what it builds on. The DAG order needs no scheduler: it follows from the condition order.
6. Independent children run in parallel, up to `concurrency` in `flaiwheel.json` (optional; absent means no cap, today's behaviour). It is a runtime setting, never a policy field.
7. A child's PR targets the story branch (the forge records its `base`). Once its review and check pass, the `publish.merge` door merges it. **There's no per-slice human gate.** The base changes only through the epic's final PR, which has the ready gate. The owner can still read any slice PR, and a slice policy that wants a gate can add `gate.approved(ready)` to `publish.merge`.
8. When all children are merged, the epic checks and reviews the integrated tree, opens the final PR and waits for the ready gate.

### When things go wrong

- **A merge conflict into the story branch.** Two parallel slices touched the same lines, and the second merge fails. The door's failure plans a rework of that slice ("merge `story/<epic>` into your branch and resolve"). It counts against the slice's rework limit; the reworked tree is reviewed and checked again, and then the merge is tried again under a new key.
- **Any other merge failure, or a failed split** (a git error, no child policy): the subject escalates with the error. An approval requests the same door key again.
- **An abandoned slice** (its escalation was rejected):
  - The parent gets a `slice.abandoned` mirror whose `why` carries the child's escalation, the stuck run's own note and the owner's rejection note. It sees `children.merged` can never hold, and escalates, naming the slice and its blocked dependents.
  - The owner either rejects, which abandons the epic and closes its open children, or approves, which plans the planner to re-plan.
- **Re-planning, adding only.**
  - The planner adds new slices and never edits or removes old ones. A re-seal that removes or changes a sealed slice is refused, and the refusal lists every problem: a removed slice, a changed slice, a `replaces` of a slice that is not abandoned, a cycle after replacement. Each line's advice follows the slice's state, so taking it is accepted (an abandoned slice: add a replacement; any other: keep it as sealed).
  - A new slice can declare `replaces: S3`. Then `deps.merged` for S3's dependents and the parent's `children.merged` count the replacement instead of S3. That's how dependents of a dead slice get unblocked without editing them.
  - The re-plan's `want.seal` reopens the spec gate, and `split` creates only the new ids.

### What fan-out adds

| Addition | Why it's needed |
|---|---|
| `split` door | creates the story branch and child subjects under a receipt |
| `publish.merge` door | merges a slice PR into the story branch, never into the base |
| `slices.planned` | the DAG must be valid before the owner sees it |
| `deps.merged`, `children.merged` (both honouring `replaces`) | the DAG order, and the parent's wait |
| `match: child_of` | children come from `split`, not from issues |
| A child's branch base is the parent's story branch | slices integrate into the story, not the base |
| A merge door's failure plans a rework | resolving conflicts between parallel slices |
| A child that can never merge escalates the parent | the decided rule for an abandoned slice |
| The spec gate reopens on a re-plan's `want.seal` | re-planning goes through the owner each time |
| Journal: `want.seal.slices`; `subject.started` with `parent` and `slice` (and `issue` optional); `slice.merged` / `slice.abandoned` mirror entries; `run.stopped` reason `abandoned`; a PR's `base` | the kernel stays pure and reads one journal: cross-subject facts are mirrored into it |
| The epic's `@tree` is the integration tree | the epic checks and reviews every slice together |
| A quick seal for split policies | a slices refusal reaches the planner inside its run |
| Build-time checks: `split` needs `slices.planned` and `spec.sealed`; `children.merged` needs `split` before it; `deps.merged` and `publish.merge` only in a `child_of` policy; a `child_of` policy may not list `spec.sealed` or `split` | a policy file that could never work is refused when it loads |

### Still open

- **Should a slice PR's merge wait for its dependents' work?** No. Merging early is what unblocks them.
- **Can in-flight slices pick up siblings that merged after they started?** Not by default. The final integrated check and review catch any mismatch. A slice that turns out to need a sibling's change should have declared the dependency, and the reviewer can raise that as a finding.
- **Which DAG shapes are worth testing?** Answered by the goldens: `fanout-chain`, `fanout-diamond`, `fanout-conflict`, `fanout-replace` and `fanout-abandon`.

## Test case: always-on policies

These are policies no issue starts. Learning and simplification are simulated in [always-on-policies.md](always-on-policies.md). Bug hunting follows the same pattern.

```yaml
name: bug-hunt
on: { schedule: "wed 06:00", coalesce: true }
subject: hunt-{week}
roles:
  hunter: { template: judge, skill: bug-hunt }     # read-only snapshot of base head
deliver:
  publish.issues:                                  # opens issues for triage, a fingerprint in each body
    - base.moved_since(last: bug-hunt)
    - open_issues(label: bug-hunt) < 3
    - candidates.recorded
    - repro.confirmed                              # the Check door runs each candidate's repro command on the snapshot
close:
  filed: issues.opened
limits: { run: 30m }
priority: background
```

What makes bug hunting different from simplification:
- **A bug claim needs evidence before anyone reads it.** Each candidate carries a repro command. The Check door runs it on the base snapshot, and only candidates whose command fails as described are filed. This turns "the agent thinks there's a bug" into a deterministic check, and it filters out hallucinated bugs at no cost to the owner.
- **Filed bugs go to triage, not straight to a story.** A bug found by an agent is a claim to judge, and triage already does that.

What always-on policies add, taken from [always-on-policies.md](always-on-policies.md) plus bug hunting:

| Addition | Why it's needed |
|---|---|
| `on:` (an event or a schedule, with `coalesce`) instead of `match:` | no issue starts them |
| `subject:` naming from the trigger | one subject per period or source merge, which is also the dedupe key |
| `priority: background` | never competes with story work |
| `not-needed:` in `close` | close without running an agent when a precondition is false |
| `publish.issues` with fingerprints (open, rejected, published) | no flood, no re-filing what the owner rejected |
| `analyst` template and code-built journal digests | learning reads other subjects' journals, read-only |
| `repro.confirmed` | bug claims are checked before they're filed |

[always-on-policies.md](always-on-policies.md) was written against the earlier, norn-shaped draft. To align it with this model:
- **Fields from the removed draft:** it uses `@change`, `by:`, `records:` and `pr.described`. Here, `review.done@tree` replaces `review.done@change`. `by:` and `records:` are redundant where a policy has one role of a template. `pr.described` is unneeded until a policy needs a PR body as a condition.
- **Routing through a `quick` policy:** it files issues labelled `flaiwheel:quick`. With `quick` gone, simplification issues go to triage or straight to story, which is still the open call 1 in that doc.

## Everything the schema needs

| Group | Contents | Needed by |
|---|---|---|
| Core | `match`, `roles` (template + skill), `deliver`, `close`, `limits`, today's predicates and doors | story, triage |
| Fan-out (built) | `split`, `publish.merge`, `slices.planned`, `deps.merged` and `children.merged` (with `replaces`), `match: child_of`, a child branching from the parent's story branch, a failed merge door planning rework, an abandoned child escalating the parent; the journal additions and build-time checks above | epic, slice |
| Always-on | `on`, `subject`, `priority`, `not-needed`, `publish.issues` + fingerprints, `analyst`, digests | learning, simplification, bug-hunt |
| Bug hunting | `repro.confirmed` | bug-hunt |

## Next step

1. **Code step 1:** load YAML policies with the core group only. Port `story.ts` and `triage.ts`, delete them, and require the golden suite to pass byte-identical.
2. **Fan-out: done.** Epic and slice policies, the split and merge doors, and the goldens `fanout-chain`, `fanout-diamond`, `fanout-conflict`, `fanout-replace` and `fanout-abandon` (`docs/prototype/FANOUT.md`).
3. **Then always-on.** It adds triggers and subjects without issues, and gets its own golden scenarios before any real run.
