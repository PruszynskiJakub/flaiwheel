# Goal policies: primitives, explicit goals, capabilities

Status: proposed, not built. **This is the floor for policy explorations:** where an older exploration differs, this doc wins, and new explorations start from it. Its calls and conflicts were ruled on 2026-12-04 in [decisions/goal-policies.md](../decisions/goal-policies.md); where the two differ, the ADR wins.

It builds on [configurable-policies.md](configurable-policies.md) (door-derived YAML) and absorbs [policy-model-seams.md](policy-model-seams.md) (four seams, seven paper policies; not committed at the time of writing, so what still matters is carried here). It rewrites [always-on-policies.md](always-on-policies.md) and the `presence` field of [attended-runs.md](attended-runs.md) in the new form. It takes ideas from the Mega.dev course notes (cited as `s<season>e<episode>`) and uses norn's needs as test cases, not its design.

## Question

flaiwheel replaces fixed workflow steps with "checklists and doors". How should that work when:
- policies are written per team, and teams have different demands;
- work runs on different harnesses, runners and models;
- a person must be able to read a policy and predict which agents run, and when;
- the dictionary must not keep growing, and new demands must not mean rewriting the kernel or the runtime?

## Short answer

- **A checklist is the right direction, but nothing is ever unchecked.** An item is evidence bound to a version of the world (a diff, a tree, a base, a spec hash). It holds while that version is current. A stale branch doesn't uncheck anything: the base moves, and the evidence stops matching.
- **Checklists sit in front of doors, not in front of "delivered".** A door is the only place flaiwheel acts on the outside world. "Delivered" is an observation (the PR merged).
- **Seven primitives:** subject, observation, evidence, condition, door, capability, limit.
- **A closed grammar of 13 words, an open vocabulary of modules.** The kernel interprets only the grammar. Triggers, capabilities, doors, observations and predicates are modules with a fixed interface; adding one changes neither the kernel nor the runtime core.
- **One goal, one producer.** Each goal is produced by exactly one of an agent (`by`), a check (`run`), a person (`approve`), a door (`door`) or the world (`observe`). It says what it vouches for (`on`), what it comes after (`needs`) and who reacts when it fails (`rework`). The order is readable from the file, but there are no transitions: reruns come from staleness, as in `make`.
- **Six goal states, transitive holding, one agent at a time.** A goal is off, blocked, due, producing, failed or holds, and it holds only while what it needs holds. Each tick starts every due check, door and wait, and plans at most one agent run, in graph order. A person is asked last (section 7).
- **Composition is flattened when a policy loads.** `extends`, `without` and team overlays become one flat goal graph before the kernel sees it, so changes to composition are loader changes.
- **Three files:** policies say *what must be true* for a kind of work, team overlays add *what extra must be true* for a risky area, the crew says *who does it* (harness, runner, model).

## 1. From "checklist" to evidence bound to versions

The naive model: a story has a checklist; when every item is checked, the story is delivered; outside events such as a stale branch uncheck items. Three corrections.

**Items are derived, not stored.** An item is a claim with evidence: "tests passed at tree T", "the owner approved spec hash H". It holds while the version it vouches for is still the current one. Nobody writes "uncheck" logic: the state is a pure fold over the journal plus the current versions. Mega makes the same point: approvals hold "for exactly that version" (s04e05) or "only for the same request" (s04e01), and status is rebuilt from an append-only journal (s04e01). In flaiwheel, `spec.sealed` already works this way (`approvedHash === hash`). Gates and findings don't: `gate.approved` checks only the decision (`src/kernel/rules.ts`), so an approval given at tree T still counts after a rework to T′, and a finding resolved at T stays resolved at T′ even if T′ undoes the fix. That is a hole in the shipped policies, not a missing feature.

**Checklists guard doors.** Work inside flaiwheel is cheap to redo. Opening a PR, merging, filing issues are not. So conditions guard doors, and staleness matters only for a door not yet crossed, or for an effect that is still open.

**Items differ by who can make them true.** Code can run a check. Only an agent can review. Only a person can approve. Only the forge can say "merged". This decides when agents run (section 7).

### What the naive model misses

**Invariants of open effects.** Once a door is crossed, its effect stays open: a PR waits for review. Some goals must keep holding while it is open, such as "the branch is up to date with main". This is an ordinary goal that needs the PR and is `on: base`: when main moves, it goes stale, and its producer repairs it. norn's base-update pass becomes a goal, not a step.

**Attested, computed, decided, observed.** "The judge says done" is a claim. "Tests passed" is computed. "The owner approved" is a decision. "PR merged" is observed. Doors that are costly to cross can refuse evidence that is only attested. Mega's reopened ticket (s04e05) adds that done is also judged after the fact, from outside. A regression is a new observation that starts a new subject linked to the old one, not a reopened checkbox (s03e05 does this with a recurring Sentry issue).

**Every outside event either changes a version or becomes evidence.** A base move changes a version, and the goals bound to it lapse. An owner's comment on the PR becomes evidence (an unresolved comment), which an `observe` goal reads. An event that does neither doesn't belong in a delivery policy; it probably starts a new subject.

## 2. Primitives

| Primitive | What it is | Today |
|---|---|---|
| **Subject** | something with a goal; can nest (an epic's goal is its children merged) | subject, `child_of` |
| **Observation** | a fact about the world from a sensor: base sha, PR merged, PR comments, a schedule firing. A repeat delivery is a duplicate; the same event with new content is a change (s04e04). | `event.received`, issues and merges only |
| **Evidence** | a journal entry with an author class, the versions it vouches for (diff id **and** tree id, spec hash, base) and its provenance (harness, model, runner, stamped by the runtime) | partly: `tree` on checks and reviews |
| **Condition** | a pure predicate: evidence exists and its versions match the current ones | `rules.ts`, bindings ad hoc |
| **Door** | an outward effect: keyed, with a receipt, guarded by conditions, refusing with what's missing | doors |
| **Capability** | what an agent may do: write the spec, change the tree, judge a snapshot, decide, analyse. Each lists the guarantees it needs (judge: read-only). | templates, but producers are wired to role names |
| **Limit** | a budget on producing (rework rounds, run time) and on waiting (`wait`). Past it, the escalation gate opens. | rework and time; waits have none |

The kernel is a reconciliation loop: observe, fold, derive each goal's state, start what is due (section 7).

## 3. Grammar and vocabulary

Two layers, kept apart on purpose:
- **The grammar** is the structural words. The kernel interprets them. It is small and closed: a change is a decision and a kernel change, and should be rare.
- **The vocabulary** is the named things the grammar points at. Each entry is a module with a fixed interface. Adding one is adding a module.

Today the two are mixed: every new predicate (`deps.merged`, `slices.planned`) has meant new branches in the kernel (`FANOUT.md` §6). This split is meant to end that.

### 3.1 The grammar: 13 words

**Policy level (7)**

| Word | Meaning |
|---|---|
| `policy` | the name |
| `extends` / `without` | start from another policy, dropping named goals |
| `starts` | the trigger (a vocabulary entry) with its params, including `per:`, the dedupe key. A policy without `starts` is a base: it can only be extended. |
| `if` | the subject runs only if this holds; otherwise it closes `skipped` without running anything |
| `goals` | goal name → goal |
| `done` | a list of goals; the subject closes when any of them holds, with that goal's name as the reason |
| `limits` | `rework`, `time`, `wait` |

**Goal level: one producer plus modifiers (6)**

| Word | Meaning |
|---|---|
| `by` · `run` · `approve` · `door` · `observe` | **exactly one** per goal: an agent capability, a named check, a person, an outward effect, a fact about the world |
| `on` | what the goal vouches for: goal names, or `base` / `period`. It implies needing them. A change there makes the goal stale. |
| `needs` | order only: "after these", without vouching for them |
| `rework` | the capability that reacts when the goal fails |
| `if` | the goal applies only when this holds |
| `with` | params for the producer, checked against its module's schema |

**Expressions** in `if:` have one small, closed form:

```
expr := atom | atom <cmp> number | not expr | [expr, …]    # a list means AND
atom := name | name(args)                                  # a predicate from the vocabulary
```

There is no OR inside one expression. Overlays give OR: two overlays that add the same goal under different conditions merge into one.

**Load-time flattening.** `extends`, `without` and overlays are resolved when the policy loads, into one flat goal graph. The kernel only ever sees that graph. Merge rules:
- **`extends`** is the author's own derivation: a goal entry in the child replaces the parent's entry whole; `limits` keys given in the child replace the parent's.
- **Overlays** (section 5) only tighten: goals merge by name, `needs`, `on` and list params take the union, a producer must match or the load fails, limits take the minimum. A policy's `without:` acts before overlays, so it can't remove them.
- **An overlay applies whole or not at all.** A fragment without a producer hooks into a goal the policy already has. If any goal an overlay hooks into is missing from a policy, no part of that overlay applies to it, and `explain` names the missing hook. So the size overlay in section 5 doesn't reach `triage` (it has no `code`), and the migration overlay doesn't reach `slice` (its `without:` removed `ready`). To reach fewer policies than that, an overlay says so in its `if:` with `policy(…)` or `extends(…)`.
- **No dangling goals.** After flattening, a goal that nothing needs and no `done` reaches fails the load. So an overlay can't leave behind a goal that never runs.

**Pinning.** `subject.started` records the hash of the flattened graph. A subject runs under that graph until it closes, even if the files change. `flaiwheel policy migrate <subject>` moves it on purpose.

### 3.2 The vocabulary: one module per entry

| Kind | Entries | A module declares |
|---|---|---|
| triggers | `issue`, `merged`, `every`, `child-of` | params, the subject id from `per:`, the sensor it needs |
| capabilities | `writer`, `builder`, `judge`, `decider`, `analyst`, each with an optional `/skill` | guarantees needed, which view it vouches for, `with:` schema |
| checks | names from the repo's `checks` (`tests`, `lint`) | the command lives in repo config, not in policies, so a built-in policy works in any repo |
| doors | `open-pr`, `mark-ready`, `update-branch`, `merge`, `label`, `split`, `file-issues` | params, effect key, replay check, which view it vouches for |
| observations | `pr-merged`, `pr-comments-resolved`, `deps-merged`, `children-merged`, `integrated-tree`, `window` | the sensor (poll or webhook), evidence class |
| repo observations | names from the repo's `observations` (`jira-done`, `deployed`) | a command that prints the current value, and a poll interval. Like checks, they live in repo config, so a fact from an outside system needs no runtime module and no fork |
| predicates | `paths`, `only-paths`, `labels`, `size`, `friction`, `base-moved`, `open-issues`, `room`, `lessons`, `policy`, `extends` | args and inputs; pure over the journal and observations |

**Which view `on:` means comes from the producer.** A check and `update-branch` vouch for the **tree**. A judge and an approval vouch for the **diff** (merge-base to head, as a patch id). So a clean update of the branch reruns tests and keeps the review and the approval, and a conflict resolution that changes the diff reruns both. Evidence records both ids, so a dotted override (`on: code.tree`) can be added later without losing history.

**What a goal produces is also set by its producer, and `explain` prints it.** There are five kinds:
- *code*: the branch's diff id and tree id, read from the branch whoever moved it (`by: builder`, `observe: integrated-tree`);
- *text*: a content hash (`by: writer`);
- *decision*: an outcome or an approval, bound to the versions it was given for (`by: decider`, `approve`);
- *receipt*: a door's effect key and result;
- *fact*: an observation's current value.

`on: X` goes stale when X's product changes: a new diff or tree, a new hash, a new decision, a new receipt, a new value. So `split: { on: spec-approved }` reruns only if the owner decides again. Through `extends`, a goal can change its producer only to one that makes the same kind: in `epic`, `code` is observed, not built, and it is still code. `policy check` refuses an `on:` edge to a kind the producer can't consume, such as a judge `on:` a decision.

**Wakes are derived.** Each trigger, `observe:` goal and `on: base` names the sensor it needs. The runtime watches only those, per subject, and `explain` lists them. Mega's hook, "for this job, when this happens, then do that, until the job ends" (s04e04), is all there: the subject is *for*, the observation is *when*, the subject's end is *until*, and *then* is derived from the due goal.

**Fixed kernel behaviour,** written in no policy: crash retry; stuck or stopped runs escalate; the rework, time and wait limits escalate; a rejected escalation closes `abandoned`; a refused door lists what's missing.

### 3.3 What a change costs

| Change | Kernel | Runtime | Files |
|---|---|---|---|
| a team's new demand | – | – | an overlay |
| a new kind of work | – | – | a policy |
| a new check | – | – | the repo's `checks` |
| a new method | – | – | a skill (`judge/security`) |
| a new harness, runner or model | – | an adapter | the crew |
| a fact from an outside system (Jira, a deploy) | – | – | the repo's `observations` |
| a new door, observation, predicate or trigger | – | a module | uses it |
| a new grammar word | **yes** | maybe | – |

The rule for growing the schema applies to the last row, and can stay strict there.

## 4. Policies written in it

One built-in base holds what every PR-delivering policy shares:

```yaml
# built-in: pr-delivery (no starts: a base, only extended)
policy: pr-delivery
goals:
  code:           { by: builder }
  tests:          { run: tests, on: code, rework: builder }
  review:         { by: judge, on: code, needs: [tests], rework: builder }
  pr:             { door: open-pr, needs: [review] }
  up-to-date:     { door: update-branch, on: base, needs: [pr], rework: builder }
  comments:       { observe: pr-comments-resolved, needs: [pr], rework: builder }
  ready-approved: { approve: owner, on: code, needs: [pr] }
  ready:          { door: mark-ready, needs: [ready-approved, up-to-date, comments] }
  merged:         { observe: pr-merged, needs: [ready] }
done: [merged]
limits: { rework: 2, time: 60m, wait: 3d }
```

The names of its goals are a public API: overlays hook into them. A rename is a breaking change with an alias period. Where an overlay hooks in decides what its extra goal guards:

| Hook into | `needs:` added here means | Typical use |
|---|---|---|
| `code` | before any code is written | a spec, a design approval |
| `pr` | before anything is public | an extra agent review, an extra check |
| `ready` | before a person is asked to merge | an approval of the diff |

`merged` is not a hook in `story`: it is observed, and a `needs:` on it doesn't stop the forge from merging. In `slice`, `merged` is the `merge` door, so it is a hook there. `epic` observes `code`, so a hook on `code` waits for the children. `slice` has no `ready`, so overlays that hook into `ready` don't reach it (section 3.1); they apply to the epic's own PR instead.

```yaml
policy: story
extends: pr-delivery
starts: { issue: { labels: [flaiwheel] } }
goals:
  spec:          { by: writer }
  spec-approved: { approve: owner, on: spec }
  code:          { by: builder, needs: [spec-approved] }
```

```yaml
policy: hotfix
extends: pr-delivery
starts: { issue: { labels: [flaiwheel, hotfix] } }
limits: { rework: 1, time: 30m }
```

```yaml
policy: triage
starts: { issue: { unlabelled: true } }
goals:
  outcome:  { by: decider }
  labelled: { door: label, on: outcome }
done: [labelled]
limits: { rework: 0, time: 30m }
```

```yaml
policy: epic
extends: story
starts: { issue: { labels: [flaiwheel, epic] } }
goals:
  spec:     { by: writer/slice }                                     # spec.md + slices.json
  split:    { door: split, on: spec-approved, with: { child: slice } }
  children: { observe: children-merged, needs: [split], rework: writer/slice }   # an abandoned slice → re-plan
  code:     { observe: integrated-tree, needs: [children] }
```

```yaml
policy: slice
extends: pr-delivery
starts: { child-of: epic }
without: [ready-approved, ready]
goals:
  deps:   { observe: deps-merged }
  code:   { by: builder, needs: [deps] }
  merged: { door: merge, needs: [review, up-to-date, comments] }     # into story/<epic>, no person
```

Precedence: the more specific `starts` wins (hotfix and epic over story); a tie is a load error, not file-name order.

## 5. Team overlays

An overlay is a policy fragment: `if:` plus `goals:`, in the same grammar. There's no separate team syntax.

```yaml
# .flaiwheel/team.yaml
inherit: [github:acme/flaiwheel-org]
overlays:
  - goals:                                     # no if: a floor for every policy
      pr: { with: { wall: [INTERNAL-ONLY] } }

  - if: paths(migrations/**)
    goals:
      migration-approved: { approve: owner, on: code }
      ready: { needs: [migration-approved] }   # union: hooks into the graph

  - if: paths(src/auth/**)
    goals:
      security-review: { by: judge/security, on: code, needs: [tests], rework: builder }
      pr: { needs: [security-review] }

  - if: size(files) > 40
    goals:
      spec:          { by: writer }            # even a hotfix, if it's huge
      spec-approved: { approve: owner, on: spec }
      code:          { on: [spec-approved] }   # waits for it, and redoes code built before it
```

- **Floors are overlays without `if:`.** Overlays only tighten (Mega: "we never loosen an expectation", s04e01).
- **Loosening lives in policies.** An overlay can't drop a goal or add an `if:` that turns one off. Skipping review for docs-only changes is the policy's call: `review: { by: judge, on: code, needs: [tests], rework: builder, if: not only-paths(docs/**) }` in the policy, or a separate `docs` policy. An off `review` counts as holding, so `pr` still opens (section 7).
- **The owner is the only approver, for now.** `approve:` takes only `owner`, as `gate.decided` does today (`src/schema/entries.ts`). A separate approval such as `migration-approved` still gives the owner its own gate, tied to the diff it was given for. Named approvers (a DBA, a security reviewer) wait until a team needs them; they'd add a `people` block mapping names to forge identities.
- **`if:` is evaluated against observations** (paths in the diff, labels, size). A rework that starts touching `migrations/**` adds the migration approval at that point.
- **Kind of work × area of risk.** Policies vary by the kind of work, overlays by the area of risk. One file per combination would mean N×M copied policies.

## 6. Crew: staffing capabilities

```yaml
# .flaiwheel/crew.yaml
staff:
  writer:  { harness: claude-code, model: sonnet }
  builder: { harness: claude-code, model: opus,  runner: worktree }
  judge:   { harness: pi,          model: gpt-5, runner: snapshot }
  decider: { harness: claude-code, model: haiku }
  judge/security: { harness: claude-code, model: opus }

runners:
  worktree: { kind: local }
  snapshot: { kind: local, readonly: true }
  sandbox:  { kind: container, image: ghcr.io/acme/agent, network: off }

fallback:
  judge: [pi/gpt-5, claude-code/opus]    # quota or outage → next one

presence:
  writer: attended                       # attended | headless | either

background: [learn, learn-distill, simplify]   # never compete with story work

apart:
  - [builder, judge]                     # never the same model family

notify:
  waiting: [slack:#acme-delivery]        # an approval, a question or an escalation waits
```

- **Guarantees, not tools.** A capability lists the guarantees it needs, and harnesses and runners list the guarantees they provide. `judge` needs read-only: a harness that denies writes or a runner with a read-only filesystem gives it. A crew that can't meet a capability is refused when it loads. A new harness is an adapter that declares its guarantees, nothing more.
- **Provenance makes demands checkable.** Evidence records harness, model and runner. So "the judge's model family differs from the builder's" is a predicate over the journal, not a promise in a config file.
- **Independence is a crew constraint.** `apart` names capabilities that must never share a model family. A crew whose staffing breaks it is refused when it loads. Evidence from a fallback that breaks it doesn't count, because provenance records the model. Whether a different harness is required too is call G.
- **Notifications are staffing.** No goal is "tell Slack". The runtime already writes every waiting gate to `NOTIFY.md`; `notify:` sends the same list to sinks, each one an adapter. A policy never names a sink.
- **Machine overrides** (`~/.config/flaiwheel/crew.yaml`) may change how, for example a local model, within the same guarantees. They never change what.
- **Presence and priority are staffing.** Whether a person sits beside a run ([attended-runs.md](attended-runs.md)) and whether a policy runs in the background are about how work runs, not what must be true. An attended capability is planned as usual, then waits for `flaiwheel attend <subject>`; the doors guard it as they guard a headless run.

## 7. How goals behave, and when agents run

### Goal states

Each goal is in exactly one state, derived on every tick from the journal and the current versions:

| State | Meaning |
|---|---|
| **off** | its `if:` is false. For `needs:` it counts as holding; it never satisfies `done:` |
| **blocked** | a goal in its `needs:` or `on:` doesn't hold |
| **due** | not off, not blocked, and no evidence at the current versions (never produced, or stale) |
| **producing** | an agent run, a check or a door is under way, or a wait (`approve`, `observe`) is open |
| **failed** | its latest evidence at the current versions is a failure: a failing check, a blocking finding, a failed door, a rejected approval |
| **holds** | its evidence matches the current versions, **and every goal it needs holds** |

Rules:
- **Holding is transitive,** as a `make` target is up to date only while its prerequisites are. If a rework after the PR opened makes `review` stale, `pr` stops holding, so `ready` waits for the new review. Producing a door whose effect already exists is just its replay check, so the PR isn't opened twice.
- **A failure lapses when its rework run ends.** A failed goal plans its `rework:` capability, with the failure in the brief. Once that run ends, the failure is no longer current and the goal is due again, even if nothing it is `on:` changed. Example: `up-to-date` fails on a conflict, a builder resolves it, then `update-branch` runs again and finds nothing to do. A failed goal with no `rework:` escalates.
- **A rejected approval is a failure whose rework defaults to the producer of what it's `on:`.** If `spec-approved` is rejected, the writer runs again with the owner's note, as `story` does today. It doesn't count against the rework limit, since every round needs a person.
- **An off goal never closes a subject.** If `done: [merged]` names an off `merged`, the subject waits; it doesn't close. Waiting for a window is a fact, not an `if:`: `window: { observe: window, with: { not: [fri] } }` plus `ready: { needs: [window] }`. The window goal holds only while the window is open, so no new grammar word is needed.

### The rule

On each tick, for each open subject:
1. Derive every goal's state.
2. Start everything due that needs no agent: run due checks, cross due doors one at a time in graph order, open due waits. A wait blocks only the goals that need it.
3. Plan at most one agent run: the first goal in graph order that is due with a `by:` producer or failed with a `rework:`.

**Graph order** is a topological sort of the flattened graph. Ties go by declaration order: the base, then the policy, then overlays in `team.yaml` order. `explain` prints it.

**People last.** An `approve` goal is due only once every other goal `on:` the same target and produced by a check or an agent holds. Nobody is asked to approve a diff whose tests or review are still missing. `migration-approved` is `on: code` with no `needs:`, so this rule, not its author, keeps it from asking the owner right after T1.

**An agent runs only because a named goal is due and the file says an agent produces it.** It never picks the next step for the subject. Inside its run it chooses freely how to do its one job (Mega: "principles over procedures", s02e03). One agent runs per subject at a time, as today. Goals produced by read-only capabilities (judge, analyst) may later run in parallel, each in its own snapshot (not built, see section 9).

### A story, tick by tick

Issue #7, labelled `flaiwheel`, touches `migrations/`:

```
issue #7 seen               → subject starts: story (+ overlay migrations), graph pinned
due spec                    → ▶ AGENT writer      writes spec.md, ends
due spec-approved           → ⏸ owner             approves spec hash H
due code                    → ▶ AGENT builder     commits T1, ends
due tests                   → ⚙ check tests        passes at T1
due review                  → ▶ AGENT judge       1 blocking finding, ends
review failed → rework      → ▶ AGENT builder     rework 1/2, commits T2, ends
                               (the diff changed: tests and review are stale)
due tests                   → ⚙ check tests        passes at T2
due review                  → ▶ AGENT judge       no findings, ends
due pr, migration-approved  → 🚪 open-pr            PR #12
                              ⏸ owner             asked: migration-approved (people last: tests, review hold)
due up-to-date, comments,   → 🚪 update-branch      already up to date
    ready-approved            👁 comments          none open
                              ⏸ owner             asked: ready-approved
   … main moves …
up-to-date stale (on base)  → 🚪 update-branch      clean merge: tree T3, diff unchanged
tests stale (tree changed)  → ⚙ check tests        passes at T3; pr blocked meanwhile; review, approvals hold
owner approves both
due ready                   → 🚪 mark-ready
due merged                  → 👁 waits for the forge (wait limit 3d)
merged observed             → done: merged
```

Five agent runs, each short with one job. Everything else was code, the owner or the world. Had the update conflicted, `update-branch` would have failed and its `rework: builder` would have planned a builder to resolve the conflict. When that run ended, `update-branch` would have run again, and the changed diff would have sent the review and both approvals round again.

### What the agent gets

A brief built by code: which goal is due or failed and why, what it is `on:`, earlier findings, how to record evidence and end. If the agent asks to cross a door early, the door refuses and lists what's missing.

### What you can see

```
$ flaiwheel status is-7
story #7  "Add refund ledger"   overlays: migrations

  spec                ✓ writer r1
  spec-approved       ✓ owner · spec H
  code                ✓ builder r3 · diff 9e2a1f0 (rework 1/2)
  tests               ✓ tests @ tree 4b1c2d0
  review              ▶ judge r4 running · needs tests ✓ · on code 9e2a1f0
  pr                  ○ needs review
  up-to-date          ○ needs pr · on base
  comments            ○ needs pr
  migration-approved  ○ approve: owner · on code · after review (people last)
  ready-approved      ○ needs pr · approve: owner
  ready               ○ needs ready-approved, up-to-date, comments, migration-approved
  merged              ○ needs ready
```

Every planned run writes the same reason into the journal: "judge r4: `review` due, `on: code` changed, needs hold". `flaiwheel policy explain story --paths migrations/x.sql` draws this graph before anything runs, with overlays merged and each line labelled with its source file.

## 8. Always-on: learning and simplification

No new grammar. These use `starts` with other triggers, `if:` at policy level, and modules.

### Learning, part 1: harvest after each merge

```yaml
policy: learn
starts: { merged: [story, hotfix, epic], per: source }   # not learn-distill: no loop
if: friction(source)            # rework, refusals, blocking findings, rejected gates, crashes, questions
goals:
  lessons: { by: analyst, with: { reads: source } }       # read-only: repo + the source journal
done: [lessons]
limits: { time: 10m }
```

A smooth merge closes `learn-is-7` as `skipped`, with no agent run.

### Learning, part 2: distill weekly

```yaml
policy: learn-distill
extends: pr-delivery
starts: { every: mon 07:00, per: week, catch-up: once }
if: lessons(recurring: 2)
goals:
  code: { by: builder/distill, with: { paths: [AGENTS.md, .claude/skills/**, src/recipes/**], cites: lessons } }
limits: { rework: 1, time: 30m }
```

A lesson seen once stays in the journal. A recurring one becomes a change, through the same review, PR and owner approval as a story (Mega s03e05: "promote repeated guidance into enforcement"). On merge, the cited lessons count as published.

### Weekly simplification

```yaml
policy: simplify
starts: { every: mon 06:00, per: week, catch-up: once }
if: [base-moved, room(issues)]
goals:
  candidates: { by: judge/simplify-scan, on: base }       # read-only snapshot of main
  issues:     { door: file-issues, on: candidates, with: { labels: [simplify], fill-to: 3, skip: [open, rejected] } }
done: [issues]
limits: { time: 30m }
```

`room(issues)` reads the cap and labels from goal `issues`, so the cap is written once. Output is issues, not code: a person decides before code is written. A dropped candidate isn't queued; if it's still true next week, the scan finds it again.

**Bug hunting** has the same shape, plus one goal between `candidates` and `issues`: `repro: { run: repro, on: candidates }`, where the `repro` check runs each candidate's command and passes only when it fails as described. Only bugs that reproduce are filed.

### Guards, each visible in the files

| Risk | Guard |
|---|---|
| learning from its own PRs, forever | `starts.merged` lists sources; `learn-distill` isn't one |
| a flood of issues | `if: room(issues)` + `fill-to` |
| re-proposing rejected ideas | `skip: [rejected]` fingerprints |
| scanning when nothing changed | `if: base-moved` |
| piled-up runs after downtime | `catch-up: once` |
| background work starving stories | `background:` in the crew |
| distill editing product code | `with: { paths }` on `builder/distill` |

## 9. Weak spots and the cost of deferring

Scale: **S** only the loader or one module changes, and no running subject notices. **M** the kernel or journal changes, and subjects in flight need a migration or a rerun. **L** existing evidence or teams' files change meaning.

| # | Weak spot | Revision in this doc | Do now | Cost if demand comes later |
|---|---|---|---|---|
| 1 | which view `on:` means is set by the producer, not the file | producer default; dotted `on: code.tree` reserved | **evidence records diff id and tree id** | S; M if only the tree is recorded (old evidence can't answer "which diff?") |
| 2 | heavy `without:` and overrides | built-in `pr-delivery` base; `policy check` warns past a third removed | yes | S: composition is flattened at load |
| 3 | a cap written twice | `room(issues)` reads it from the door goal | yes | S |
| 4 | the `if:` expression form | fixed small grammar; OR through overlays | yes | S per addition (`any:` at top level); the risk is creep, not cost; changing what an existing predicate means is M |
| 5 | the shared tail | `pr-delivery`; **its goal names are a public API** | freeze the base names | M–L for a rename: every overlay that names it breaks, loudly |
| 6 | editing a policy while subjects run | pin the flattened graph's hash at start | **yes** | M–L: running subjects have no record of what they started under |
| 7 | an overlay naming a goal the policy lacks | the overlay applies whole or not at all; a dangling goal fails the load | **decide now** | M: the first behaviour shipped becomes what teams rely on |
| 8 | parallel goals within a subject | only read-only capabilities, each in a snapshot | don't promise until built | M: `decide`, the launcher, the one-live-run guard and the goldens |
| 9 | one close condition | `done:` is a list, closes on any | yes | S |
| 10 | goal states and order | six states, transitive holding, graph order, people last (section 7) | **yes, before the interpreter** | M: the goldens encode an order; changing it later changes every trace |

Four get expensive if left: **recording both ids (1)**, **pinning the graph (6)**, **overlay targeting (7)** and **goal states and order (10)**. Each bakes a decision into journals or teams' files. The rest stay S because of load-time flattening.

## 10. Test cases: norn's needs and a policy author's

| Need | Construct here |
|---|---|
| skip review for docs-only changes | in the policy, `review: { …, if: not only-paths(docs/**) }`; an off goal counts as holding for `pr`. Overlays can't loosen |
| don't merge on Fridays | a `window` observation that `ready` needs; never an `if:` |
| the judge on a different model family from the builder | `apart:` in the crew |
| gate on a Jira status or a deploy | a repo observation: a command in repo config, like a check |
| ping Slack when an approval waits | `notify:` in the crew |
| a cost or token budget | not yet: call O |
| rerun a goal anyway, or waive it once | `flaiwheel rerun` and `flaiwheel waive`: owner entries in the journal (section 11) |
| `labels(security)` OR `paths(src/auth/**)` | two overlays adding the same goal; `any:` stays reserved |
| skip a full review when only the base moved | a judge vouches for the diff; a clean update changes only the tree |
| update the branch when the base moves | `up-to-date: { door: update-branch, on: base, rework: builder }` |
| react to a person's review comments | `comments: { observe: pr-comments-resolved, rework: builder }` |
| wait for CI | an `observe` goal plus the `wait` limit |
| end early ("cannot reproduce") | `done: [merged, cannot-reproduce]` |
| chain rounds (triage → fix) | an outcome starts a new subject (a trigger module) |
| release prep | its own policy; domain rules live in its skill |

## 11. Tooling

- `flaiwheel policy explain <policy> [--paths …]`: the flattened graph in graph order (base, policy, fired overlays, crew), what each goal produces, the view each `on:` means, the derived wakes, overlays not applied and the missing hook, each line's source file.
- `flaiwheel policy match <issue>`: which policy wins and why.
- `flaiwheel policy check`: refuses cycles, goals with zero or two producers, goals nothing needs and no `done` reaches, a `rework:` capability that can't produce what it reacts to, an `on:` edge to a kind the producer can't consume, a goal overridden through `extends` by a producer of another kind, unknown checks or repo observations, a crew that can't meet guarantees, `observe` goals with no wait limit, overlays that loosen; warns when `without:` removes more than a third of a parent.
- `flaiwheel policy migrate <subject>`: move a running subject onto the current graph.
- `flaiwheel status <subject>`: the goal graph with each goal's state and the reason for each run.
- `flaiwheel rerun <subject> <goal> --note …`: the owner makes a goal stale. The entry counts as a new version of the goal's inputs, so the goal and everything `on:` it go round again.
- `flaiwheel waive <subject> <goal> --note …`: the owner decides that a goal holds. The waiver is bound to the current versions and lapses when they change, like any approval. It is a decision, not an attestation, so doors that refuse attested evidence accept it. Whether a policy can mark a goal unwaivable is call N.

## 12. How this maps to today

| Here | Today |
|---|---|
| `goals:` with one producer each | `deliver:` lists, the producer table, `next()` rules in the kernel |
| `on:` with views set by the producer | `@tree`, `spec.sealed`'s hash; gates and findings bound to nothing |
| `by: <capability>/<skill>` | role names hard-coded in `PRODUCERS`, launch, brief and fold; `fixer: { template: builder }` is refused |
| `needs:` | the order of the `deliver` list, a route nobody sees; refusals use a second, fixed order |
| vocabulary modules | predicates and producers as kernel branches (`FANOUT.md` §6: `integrationTree`, `replanDue`, `deadSlices`) |
| `approve: owner` as its own goal | gates as a closed enum (`spec`, `ready`, `escalation`) |
| `update-branch` on base, `comments` observed | nothing: a base move or a PR comment changes nothing |
| `wait` limit | a condition with no producer (`pr.merged`) waits forever, silently |
| overlays, crew | `flaiwheel.json` `limits` (silently overriding every policy), `wall`, `harness` |
| graph pinned per subject | policies re-read on every tick |

### What the older explorations still hold

- [configurable-policies.md](configurable-policies.md): repos write their own policies; a capability's method is a skill name, never free text in YAML; no orchestrating agent; every fan-out owner decision (slice PRs into the story branch, an abandoned slice escalates the parent, re-planning only adds, no per-slice gate).
- [always-on-policies.md](always-on-policies.md): the simulation traces, the edge cases and the agreed calls 2–4 (learning per merge and weekly; learning changes only AGENTS.md, skills, recipes and checks, always through a person; recurrence threshold 2). Its YAML is superseded by section 8.
- [attended-runs.md](attended-runs.md): the whole design (thin `attend`, no multiplexer, same doors, takeover at escalation), with `presence` moved to the crew.
- The seven paper policies of the seams analysis (hotfix, docs, security plus normal review, DBA gate, dependency bump, rework after approval, base moved) are the regression set for this format. Their YAML is in [policy-model-seams.md](policy-model-seams.md); step 3 below rewrites them as goals.

## Conflicts and calls

Ruled on 2026-12-04 in [decisions/goal-policies.md](../decisions/goal-policies.md). In short: the limits ADR gains `wait` and no cost limit (O); the schema rule stays for the grammar, with overlays as its one exception; `goals:` answers the old rejection; the prototype contracts are frozen and a v1 spec replaces them. Calls A, B, C, E, F, J, K, L and M follow this doc's leans, with details added there (the whole graph pinned in the journal, the crew not pinned, `if:` evaluated every tick, people last waiting only for checks and agents). D, G, H, I, N and P are open on purpose and not in v1.

## Next step

1. ~~Rule on the conflicts and grill the open calls; record an ADR~~: done, [decisions/goal-policies.md](../decisions/goal-policies.md).
2. ~~Port epic and slice~~: postponed with fan-out. Tried early on paper and in a simulator: [fanout-goals.md](fanout-goals.md). It needs no new grammar word, and it found two v1 bugs that also hit `story`.
3. ~~Write the v1 spec and the goldens on paper~~: [docs/SPEC.md](../../SPEC.md), [docs/GOLDENS.md](../../GOLDENS.md). The spec adds four rules this doc didn't state (its Appendix B); where they differ, the spec wins for v1.
4. Build `policy explain` and `policy check` first in the new repo, so the format can be judged by reading their output.
