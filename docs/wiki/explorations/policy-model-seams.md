# Policy model seams

Status: proposed, not built. Nothing here is decided. It's input for a grilling session on whether the policy model in [configurable-policies.md](configurable-policies.md) needs reshaping before always-on policies are built on top of it.

## Question

Can a developer adopting flaiwheel write the policies they actually need with today's model? If not, is the gap in vocabulary (add predicates and doors) or in the model's shape (how conditions, roles, order and evidence fit together)?

## Short answer

Mostly the shape. Of seven realistic policies tried on paper below, two can be written today, two more need the model's shape changed, and three need new vocabulary. Two of those three also hit a correctness gap, not just a missing word: **conditions don't say what they vouch for**, so an approval or a resolved finding outlives the tree it was given for, and nothing reacts when the base moves.

This proposes four seams, not a rewrite. The three from the usability assessment:
1. the condition is the unit
2. order is explicit or derived
3. fan-out moves out of the kernel

Plus one this test adds:

4. evidence is bound to what it vouches for, and every wait has a limit.

## This test and the rule for growing the schema

[configurable-policies.md](configurable-policies.md) decided that the schema is tested against flaiwheel's own policies only, and that a field gets in only when a flaiwheel policy we want can't be written without it. The norn port was removed because it turned norn's needs into requirements.

This test doesn't overturn that. The paper policies are a probe, not a backlog:
- **"Needs new vocabulary"**: nothing gets added because of it. The growing rule still decides.
- **"Needs a seam"**: this is the signal that matters. It means the model can't combine vocabulary it already has, and that limits flaiwheel's own future policies too. Bug hunting already needs a second judge-like role, and always-on already needs triggers other than issues.
- **A correctness gap** (rows 6 and 7): this isn't about what can be expressed. It's a hole in the policies flaiwheel already ships.

**Open call A:** does "repos write their own policies" need its own measure of what can be expressed? The current decision tests the schema only against flaiwheel's own policies, so the first test is a real repo. The alternative is to keep a small set of paper user policies like the ones below as a regression check on the model's shape, without letting them become requirements.

## The paper policies

Each is written against today's schema, then classified: **today**, **after seams** (1–4 below), or **new vocab**.

### 1. Hotfix: no spec

```yaml
name: hotfix
match: { labels: [flaiwheel, hotfix], assignee: $owner }
deliver:
  publish.pr:    [review.done@tree, findings.blocking==0, check.passed@tree(tests)]
  publish.ready: [gate.approved(ready)]
close: { merged: pr.merged }
limits: { rework: 1, run: 30m }
```

**Today.** It loads, and with no `spec.sealed` the implementer is planned at once ("nothing implemented yet").

Rough edges:
- **Briefs assume a sealed spec.** The implementer and reviewer briefs are written against one ("Make the sealed spec true", "Judge tree … against the sealed spec"; `src/runtime/brief.ts:252`, `:272`). Without a spec they judge against the issue only implicitly.
- **Precedence is hidden.** `hotfix` beats `story` only because repo policies are tried before built-ins. Among repo policies, the alphabetical order of file names decides (`src/runtime/policies.ts`). That's another order that matters but can't be seen.

### 2. Docs: lint only

```yaml
name: docs
match: { labels: [flaiwheel, docs], assignee: $owner }
deliver:
  publish.pr:    [check.passed@tree(lint)]
  publish.ready: [gate.approved(ready)]
close: { merged: pr.merged }
limits: { rework: 1, run: 20m }
```

**Today.** But:
- **A missing check loads fine.** If `flaiwheel.json` has no `lint` check, the file still loads and fails only at runtime.
- **No path restriction.** What the author really wants is "and the diff touches only `docs/**`". That needs a path predicate: **new vocab**. `wall.forbid` is global config, not per policy.

### 3. Security review alongside the normal review

```yaml
name: sensitive
match: { labels: [flaiwheel, security], assignee: $owner }
roles:
  reviewer: { template: judge }
  security: { template: judge, skill: review-security }    # refused today
deliver:
  publish.pr: [spec.sealed, review.done@tree, review.done@tree(by: security), findings.blocking==0, check.passed@tree(tests)]
  publish.ready: [gate.approved(ready)]
close: { merged: pr.merged }
limits: { rework: 2, run: 60m }
```

**After seams 1 and 2.** Today a policy has exactly one `reviewer`:
- `review.done@tree` has no `by`.
- `PRODUCERS` maps it to the role name `reviewer`, so a second judge can't be bound.
- The closest you can get today is replacing the one review: `reviewer: { template: judge, skill: review-security }`.
- `skill: review-security` is accepted without a warning, but it ends up as "the `flaiwheel:review-security` skill, if you have it". A repo has no way to ship it.

With seam 1, `review.done@tree(by: <role>)` binds any judge by template. With seam 2, the two reviews have no dependency between them, so they can run in parallel.

### 4. Migrations need a DBA gate

```yaml
name: migration
match: { labels: [flaiwheel, migration], assignee: $owner }
gates: [dba]                                               # declared gates: seam 1
deliver:
  publish.pr:    [spec.sealed, review.done@tree, findings.blocking==0, check.passed@tree(tests)]
  publish.ready: [gate.approved(dba)@tree, gate.approved(ready)]
close: { merged: pr.merged }
limits: { rework: 2, run: 60m }
```

**After seams 1 and 4, partly new vocab.** Today's gates are a closed enum (`spec`, `ready`, `escalation`; `src/schema/entries.ts:5`).
- **Seam 1** makes `gate.approved(<name>)` generic, with the gates declared in the policy.
- **Seam 4** is needed so the DBA's approval is tied to the tree it saw. See row 6: without it, a rework after approval changes the migration and the approval still holds.

Two parts stay **new vocab**:
- **Approver identity.** `gate.decided` can only be written by the `owner` author class (`entries.ts:119`), so "the DBA approved" isn't something the journal can say.
- **A gate that depends on paths.** The real want is "gate `dba` only when `migrations/**` changed", not a separate label.

### 5. Dependency bump

The natural trigger is a bot's PR (Renovate, Dependabot), not an issue. Today only issues (and `child_of`) start subjects, so this is **new vocab**, the same group as always-on's `on:`.

The version that starts from an issue shows a second gap:

```yaml
name: deps
match: { labels: [flaiwheel, deps], assignee: $owner }
deliver:
  publish.pr: [check.passed@tree(tests)]
close: { merged: pr.merged }
limits: { rework: 1, run: 20m }
```

- **The subject waits silently.** The author wants green tests to merge automatically. `publish.merge` is allowed only in a `child_of` policy, and merging into the base without a person is against the current design (the base changes only through a human gate). Without `publish.ready`, the subject sits on `pr.merged` forever. That condition has no producer, so `produce()` returns `[]`: no notification, no timeout.
- **Open call B:** is "merge into the base without a person, under strict checks" ever acceptable? If not, the deps policy should say so in its refusal instead of loading and waiting forever.

### 6. Rework after approval

This isn't a new policy. It's the shipped policies under one event.

- **Slice.** [configurable-policies.md](configurable-policies.md) says "a slice policy that wants a gate can add `gate.approved(ready)` to `publish.merge`". Do that, and the owner approves at tree T. The merge into `story/<epic>` conflicts, the door plans a rework, and the reworked tree T′ is reviewed and checked. Then it **merges with the approval given for T**. The reason: `gate.approved` checks only `decision === "approve"` (`src/kernel/rules.ts:97`), and `gateProducer` never asks again once the gate is approved (`src/kernel/next.ts`, `gateProducer`).
- **Findings.** `findings.blocking==0` is subject-wide (`rules.ts:88`). A finding resolved at T stays resolved at T′, even if T′ undoes the fix. Only a fresh review might catch it.
- **Story.** Here, nothing in flaiwheel can make a new tree after the ready gate. That is itself a gap: a person's review comments on the PR aren't events, so "please change X" can only go through rejecting a gate or through escalation.

**After seam 4.** It's not expressible today, and it isn't a vocabulary problem: the conditions just don't record what they vouch for. `spec.sealed` already does it right: approval is tied to the spec's hash (`approvedHash === hash`).

### 7. The base moved under an open PR

A story PR is open and main moves. Nothing in flaiwheel changes:
- `check.passed@tree(tests)` was proven against a tree whose base is now stale.
- The forge merge may conflict.
- There's no event for a base update.

**After seam 4 + new vocab.** Seam 4 lets `check.passed` vouch for (tree, base). A base move then makes it lapse, and the kernel sees a missing condition. Two pieces are still missing: an event source for base updates, and a producer that brings the branch up to date (a builder rework: "merge the base and resolve").

**Open call C:** [configurable-policies.md](configurable-policies.md) deliberately left out base-update passes as a norn requirement. Seam 4 makes the lapse free, but acting on it is a decision. The options are: notify only, rework automatically, or rework only when the forge reports a conflict.

### Summary

| Policy | Today | After seams | Needs new vocab |
|---|---|---|---|
| 1. Hotfix | yes (briefs assume a spec; file-name precedence) | — | — |
| 2. Docs | yes (missing check loads) | — | a path restriction |
| 3. Security + normal review | no | 1, 2 | — |
| 4. Migrations / DBA | no | 1, 4 | approver identity, a gate that depends on paths |
| 5. Dependency bump | issue-started only, waits forever | 4 (wait limit) | PR trigger; auto-merge into the base (open call B) |
| 6. Rework after approval | **wrong**: approval outlives its tree | 4 | — |
| 7. Base moved | nothing happens | 4 (lapse) | base event, update producer (open call C) |

## The four seams

### Seam 1: the condition is the unit

Today a condition is tied to a role *name* through `PRODUCERS` and a hand-written producer function in `src/kernel/next.ts`. Role names are hard-coded across the kernel, launch, brief and fold. The doc says roles can be renamed (`configurable-policies.md`, "A policy can rename one"), but `fixer: { template: builder }` is refused with "publish.pr needs role implementer". The YAML picks from built-in behaviours; it doesn't combine them.

Proposal: one registry entry per condition (`src/kernel/conditions/<id>.ts`), declaring:
- **producer template**, not role name: any role with that template can produce it, under any name, and `by: <role>` picks one when there are several;
- **evidence**: which journal entries make it hold;
- **what it vouches for**: seam 4;
- **after**: its dependencies, used by seam 2;
- **failure behaviour**: rework, escalate or retry, today scattered across `produce()` and `request()`.

Gates become generic `gate.approved(<name>)` over gates the policy declares. `spec` and `escalation` stay the kernel's own.

### Seam 2: order is explicit or derived

Today the order of the `deliver` list decides what runs next, but nothing shows it. [configurable-policies.md](configurable-policies.md) rejected "an ordered goal list beside the doors", yet the list order *is* a route. Refusals use a second, fixed vocabulary order.

Proposal:
- **Derived order.** Each condition declares its `after` (e.g. any `@tree` condition comes after `spec.sealed`; `review.done` after `check.passed` when both are listed, because the check is cheap). The working order is computed from those.
- **Visible order.** `flaiwheel policy explain <name>` shows the computed order.
- **Parallel work.** Conditions with no dependency between them can be produced in parallel within one subject.
- **One order.** Refusals and planning use the same order.

The list in YAML then becomes a plain set. A policy author can still override with an explicit `after:`. That's the only place order is written down.

### Seam 3: fan-out moves out of the kernel

`splits(policy)` branches (`integrationTree`, `replanDue`, `deadSlices`, `endedAfterSeal`) live in the generic interpreter. They'd move into the `split` and `children.merged` condition modules. The interpreter goes back to "first missing condition → its producer". This is a refactor with the goldens staying byte-identical, not a behaviour change.

### Seam 4: evidence vouches for something, and waits have limits

Each condition's registry entry names what its evidence is tied to:

| Condition | Vouches for |
|---|---|
| `spec.sealed` | spec hash (as today) |
| `check.passed@tree(x)` | tree (today), plus base sha when the policy opts in (open call C) |
| `review.done@tree` | tree (as today) |
| `findings.blocking==0` | tree: a resolution counts at the tree where it was recorded and its descendants until a review at a newer tree confirms it (open call D) |
| `gate.approved(<g>)` | tree for gates after the PR (`ready`, `dba`); spec hash for gates before it |
| `children.merged`, `deps.merged` | the sealed slice table (as today, through `sealSeq`) |

With this, going stale is generic: a condition holds only if its evidence matches the current tree, hash or base. The `ready` gate asks again after a rework. That closes row 6 without a special case.

**Waits get a limit.** A condition with no producer (`pr.merged`, `deps.merged`, a failed `publish.label`) declares `max_wait` (a default per condition, overridable in `limits`). When it passes, the kernel escalates, naming the condition. Today the subject just stops.

**Open call D:** how strict for findings? Tying them to the exact tree forces every finding to be re-judged after any rework. Tying them to "this tree or a descendant until the next review" keeps today's cost and still closes the hole when a review at the new tree reopens it.

## Tooling that doesn't wait for the seams

These help adopters today and make the seams easier to check:
- **`flaiwheel policy vocab`**: conditions, doors, templates and gates, generated from the code tables, so the vocabulary isn't learned from error messages.
- **`flaiwheel policy explain <name>`**: the route the kernel will take and the implicit additions: the escalation gate, default roles, `check.run` for builders, what `@tree` means for this policy.
- **`flaiwheel policy check`**: warnings for files that load but are wrong:
  - a check name missing from `flaiwheel.json`
  - a skill not in the plugin
  - no review and no gate before `publish.pr`
  - a policy shadowed by an earlier file
  - a wait with no producer and no gate after it
- **`flaiwheel policy match <issue>`**: which policy would take this issue, and why the others didn't.
- **`policies: { disable: [...] }`** in `flaiwheel.json`. Today the built-in `triage` can't be turned off.
- **Clear limits precedence.** Today config `limits` override every policy's limits silently (`src/schema/config.ts`, `effectiveLimits`).

## Calls for the grilling

Decided: nothing.

Open:
- **A.** Measure what user policies can express with paper policies kept as a check on the model's shape, or test only against flaiwheel's own policies?
- **B.** Is merging into the base without a person ever allowed?
- **C.** When the base moves: notify, rework automatically, or rework only on conflict?
- **D.** Findings: tied to the exact tree, or to a tree and its descendants until the next review?
- **E.** Order: derived from per-condition `after`, or kept as list order but shown by `explain`? Derived gives parallel work and a single order, but adds a concept.
- **F.** Order of seams. Seam 4's fix for the gate (row 6) is small and closes a hole in a shipped policy. Should it ship first, on its own, before any redesign?

## Next step

1. Grill the open calls, starting with F, since it decides whether anything ships before the redesign.
2. Record the outcome as an ADR in `docs/wiki/decisions/`.
3. If the seams go ahead: seam 3 first (a refactor, goldens byte-identical), then 1, 2 and 4, each with its own golden scenarios: `rework-after-approval`, `two-judges` and `wait-limit`.
