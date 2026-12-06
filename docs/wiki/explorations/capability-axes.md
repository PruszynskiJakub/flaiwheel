# What a capability bundles, and which parts should be config

Status: analysis, 2026-12-06. Nothing built. Written against [docs/SPEC.md](../../SPEC.md) and the code on `main` after the plugin-seams merge (964456d). The coupling claim is runnable: [sim/capabilities.mjs](sim/capabilities.mjs) (`bun docs/wiki/explorations/sim/capabilities.mjs`). Anything here that changes SPEC §1, §2, §5, §10.1 or §10.3, or ruling D3 ("capabilities stay code"), needs an owner ruling and an ADR.

## Question

The owner's challenge: *a capability hides and hardcodes several problems as one: (1) an executor, which is harness, model and runner; (2) a grant to write or only read; (3) an expected outcome, such as a specific file. Each should be configurable, not hardcoded.* Is that right?

## Short answer

| Claim | Verdict | Why, in one line |
|---|---|---|
| (1) The executor is folded into the capability | **Mostly wrong** | Harness and model are already outside it, in `crew.yaml` and the per-machine override. But the runner is folded in, the crew's `runner` field is parsed and then ignored, and the grant is written in Claude Code's dialect. |
| (2) The grant is a separate axis that should be configurable | **Wrong as an axis, right as a knob** | Of 108 combinations of writes × sees × shell × product, 13 are valid under rules the spec already states. The product kind fixes what a run may write and see. Only narrowing (shell, checks, extra denies) is left free, and that part should be config. |
| (3) The expected outcome is hardcoded in the capability | **Right** | It has already leaked out: `END_CHECKS` keyed by ref (`writer/pr`, `writer/slice`), a decider outcome list hardcoded in three files, `mayChange`/`endsWith` strings that are false for `writer/pr`, and an open spec question that says so. |
| "Each aspect configurable" | **Half right** | Executor, method, outcome detail and narrowing should be open. Product kind and journal protocol must stay closed: the kernel and the journal schema rest on them. |
| (missed) | **Two more axes** | Journal protocol (which agent commands and entry kinds a run may write) and presentation (9 of the module's 26 fields are prose functions). Both can be derived from the others; today each is written out per capability. |

So the capability isn't a dummy idea. It is the **product kind wearing four names**, plus things that don't belong to it. Keep the product kind closed. Derive the grant and the protocol from it. Move the outcome detail into goal params, and narrowing into params and overlays. Then delete the prose that repeats all of this per capability.

## (a) What a capability module holds today

`CapabilityModule` (`src/vocab/types.ts`) has 26 fields. Sorted by the problem each one answers:

| Axis | Fields | Config or code | Where it's read |
|---|---|---|---|
| **Executor** | none (harness and model are in `crew.yaml`) | config | `staffLine` (`src/loader/crew.ts`), `launchSubject` |
| **Workspace** (runner kind) | `runner`, `readsRepoAt` | code | `launch.ts` switch, `inputs.ts`, `brief.ts`, `summary.ts`, `ended.ts` |
| **Grant** | `toolPolicy`, `readOnly`, `mayChange` | code (data in TS) | `policyArgs` (`harness-claude.ts`); `readOnly` is **read nowhere** |
| **Product contract** (kernel) | `product`, `productIds`, `reads`, `readsBase`, `implied`, `evidence()` | code | loader validation, `kernel/products.ts`, `kernel/step.ts` |
| **Outcome detail** | `endsWith`, and outside the module: `END_CHECKS` by ref, `OUTCOMES` | code | `agent.ts` `end ok`, `tick.ts` text fill, `open-pr.io.ts` |
| **Journal protocol** | `raisesFindings`, `ownCommands`, `checkCommand`, and outside it: `CAPABILITY_ONLY`, `ONLY` | code, partly by **name** | `schema/entries.ts`, `runtime/agent.ts`, `inputs.ts` |
| **Method** | `params`, `defaultSkill`, `refSkillPrefix` | config (skills), plus a naming rule in code | loader, `launch.ts` |
| **Presentation** | `evidenceText`, `heldText`, `failedText`, `yourPart`, `readingOrder`, `finishLines`, `stopHow`, and the prose `mayChange`, `endsWith` | code | `status`, `why`, `brief`, `run-hooks` |

Seven axes, not three. Two are config already: executor and method. The other five are code.

## (b) Claim 1, the executor: mostly wrong, with four real leaks

Harness and model are staffing (SPEC §3, §10.3): `crew.yaml` per repo, `~/.config/flaiwheel/crew.yaml` per machine, a line per ref (`judge/security`) that falls back to the capability's line. A capability module names no harness and no model. `apart` checks model families across lines. That separation already holds.

What leaks:

1. **The crew's `runner` is dead config.** `StaffLine` accepts `runner: <any string>` (`src/schema/files.ts`), and nothing reads it. `launch.ts` switches on `cap.runner` alone. SPEC §3 says "a crew line may set `runner` only to one that gives the same guarantees". The code neither checks that nor uses the field.
2. **Guarantees are declared and never checked.** Both harnesses declare `guarantees: {read-only}`. No code compares them with what a capability needs, and the module's `readOnly` is read nowhere. Goal-policies §6 promised "guarantees, not tools: a crew that can't meet a capability is refused when it loads". That check doesn't exist.
3. **The runner means two different things.** *Workspace shape* (worktree, snapshot, subject folder) decides what the run can reach, so it belongs to the grant. *Backend* (a local checkout, a container, a remote VM) is the executor. Today `runner` holds only the shape, and there's nowhere to put a backend. So "runner is part of the executor" is half right: the backend is, the shape isn't.
4. **The grant is written in one harness's dialect.** `toolPolicy` holds `Bash(flaiwheel:*)`, Claude Code tool names (`Read Glob Grep Edit Write`), `restricted` (a Claude Code flag) and `mode: bypass`. SPEC §10.3 says another harness "maps it to its own or refuses". In practice a pi or codex harness would have to parse Claude permission strings. The executor's vocabulary has leaked into the grant.

Fix, small: drop `StaffLine.runner` or make it the backend; check harness guarantees against a declared need at load; state the grant in neutral terms (part c) and let each harness translate.

## (c) Claim 2, the grant: not an axis, but it has a knob

Suppose each axis could be set on its own. The simulator enumerates writes {none, own-files, worktree} × sees {none, snapshot, worktree} × shell {none, read-only, any} × product {code, text, findings, outcome}. It then applies five rules, each one a sentence the spec already contains:

| Rule | Source | Refuses |
|---|---|---|
| writes worktree ⇔ product code | §5: code is read from the branch, whoever moved it | 45 |
| writes own-files ⇔ product text | §5: text is the sha256 of its files | 45 |
| sees worktree ⇔ writes worktree | §10.1: a non-writer gets a snapshot; runs never share a runner | 48 |
| product findings ⇒ sees snapshot | §5 views: a judge vouches for the diff it read | 18 |
| shell any ⇒ writes worktree | §10.3: an allowed interpreter runs anything; a run that can write a file and run it writes anything | 24 |

Result: **13 of 108 combinations are valid, in 6 shapes out of 36** (shell aside). For `code` and `findings`, the product kind fixes both writes and sees. For `text` and `outcome`, the only freedom is whether the run sees the repo at all. Within each shape, shell can only narrow. Today's four capabilities are four of the six shapes, each at its widest shell.

The coupling is no accident. It is the trust model. **A decision vouches for X only because its producer could not change X.** A judge's evidence that "diff d has no blocking finding" means something only because the judge couldn't edit d. A writer's text hash binds the owner's approval only because the writer's files are exactly what was hashed (the c3 gap in NOTES, where `slices.json` sat outside the hash, is what happens when grant and outcome drift apart). If grants were configured freely, the loader would need these five rules to refuse the 95 broken combinations. Those rules *are* the capability, written as a validation instead of a name.

What is left, and should be config:

- **Narrowing knobs.** shell (`none` / `read-only`), `checks` on or off, extra denies, a judge that may not run checks, a decider without Bash. All of these only tighten, the way overlays only tighten (§4.2). An overlay or `with:` could set them, and the loader takes the stricter value.
- **The two free shapes.** *A decider that reads the repo* (outcome, sees snapshot) is valid and useful: triage that answers `duplicate` by reading code. It has no capability today. *A writer that sees no repo* is valid but rarely wanted.
- **The snapshot's commit can be derived.** `readsRepoAt: "base"` is false for `writer/pr`, which `launch.ts` fixes with `readsCode(graph, goal)`. The snapshot sits at whatever the goal is `on:` (the code's head for a goal on code, else the base). That is a rule, not a field.

One limit to state plainly: **a builder's grant can't be narrowed by tools.** It runs in bypass with a shell, so "may only touch `docs/**`" is unenforceable as a tool rule. It can only be an **outcome check** on the diff (the `only-paths` predicate, or a door-style refusal). For a run with a shell, a narrower write grant is really an outcome rule. That is one more reason the two axes merge.

## (d) Claim 3, the outcome: right, and the code already shows it

"Expected outcome" splits in two:

- **Product kind** (code, text, decision as findings, decision as outcome): what the kernel reads, how evidence goes stale, which views of `on:` are allowed, and what `rework:` can react to (NOTES, "rework by product kind"). It is closed and belongs to the kernel contract.
- **Outcome detail**: which files make the text, what checks them before `end ok`, which outcomes a decider may record. This is open, and today it is hardcoded in the wrong places.

The evidence:

| Symptom | Where |
|---|---|
| Two capability refs that differ from `writer` only in outcome detail: `writer/pr` (`pr.md`) and `writer/slice` (`spec.md` + `slices.json`, validated) | `END_CHECKS`, `src/vocab/capabilities/ends/index.ts` |
| The module's own strings are false for them: `mayChange: "subjects/<s>/spec.md only"`, `endsWith: "spec.md written"` | `writer.ts`; the brief works around it with `textFiles(ref)` |
| A naming rule turns a skill name into a capability ref: `judge/<area>` → `review-<area>`, any other `<cap>/<x>` → `flaiwheel-<x>` | `refSkillPrefix`, `defaultSkillOf` |
| The decider's outcomes (`accept`, `needs-info`, `duplicate`, `wont-fix`) belong to triage, yet they are hardcoded three times | `schema/entries.ts` (`Outcome` enum), `runtime/agent.ts` (`OUTCOMES`), `decider.ts` (two prose lines) |
| The spec already flags it as open: "a skill that changes what its capability does" | NOTES.md, Spec questions |

The ref `writer/pr` has to encode three things at once: a skill (`flaiwheel-pr`), an outcome (`pr.md`) and a crew line. That is the real conflation, and it sits in the *ref*, not the capability.

## (e) The two axes the challenge missed

**Journal protocol.** Which agent commands a run may call and which entry kinds it may write: `finding`/`resolve` for findings, `outcome` for an outcome. Plugin-seams c4–c5 moved the brief's half into the module (`raisesFindings`, `ownCommands`). The authority half still names capabilities: `CAPABILITY_ONLY = { "finding.raised": "judge", … }` in `schema/entries.ts` and `ONLY = { finding: "judge", … }` in `runtime/agent.ts`. So a fifth capability that raises findings needs edits in the schema. Protocol follows from the product kind: findings raise and resolve, an outcome records. Key it by product kind and the names go.

**Presentation.** Nine of the 26 fields are prose: `evidenceText`, `heldText`, `failedText`, `yourPart`, `readingOrder`, `finishLines`, `stopHow`, `mayChange`, `endsWith`. Each is written per capability, but each actually depends on the product kind, the view, the files and the checks. `writer.readingOrder` branches on `readsCode`, and `judge.readingOrder` is the same diff branch. That duplication is the smell the challenge sensed. The text is keyed by name when it should be computed from the axis values. It isn't something to *configure*: it should be **derived**, so it can't contradict the rest.

## (f) What should be configurable, and by whom

| Axis | Open or closed | Set by | Where | Today |
|---|---|---|---|---|
| Executor: harness, model, runner backend | open | repo, then machine | `crew.yaml`, `~/.config/flaiwheel/crew.yaml` | harness and model yes; backend no (dead `runner`) |
| Method | open | repo | skills, `with: { skills, do }` | yes |
| Outcome detail: files, validator, outcome set | **open** | policy author | `with:` on the goal | no: `END_CHECKS`, refs, `OUTCOMES` |
| Narrowing: shell, checks, extra deny, sees none | **open, tighten-only** | policy, overlay | `with:`, `team.yaml` | no |
| Product kind and the grant it implies | closed | the spec | kernel contract | yes, as four names |
| Journal protocol | closed | the spec | journal schema | yes, partly by name |
| Presentation | derived | nobody | computed from the rows above | no: per-capability prose |

Who may widen a grant? No one through config. Widening changes what evidence means, so it is a spec change. That is why "every aspect configurable" goes too far.

## (g) Sketch: a capability as a preset over a product kind

Not a proposal to build yet. It shows the shape once the above is applied.

```yaml
# pr-delivery, as it would read
description: { by: writer, on: code, needs: [review], with: { skills: [flaiwheel-pr], files: [pr.md] } }
# triage
outcome:     { by: decider, with: { outcomes: [accept, needs-info, duplicate, wont-fix], sees: repo } }
# epic (fan-out)
spec:        { by: writer, with: { skills: [flaiwheel-slice], files: [spec.md, slices.json], validate: slices } }
# a security review on a quiet judge
review-sec:  { by: judge, on: code, with: { skills: [review-security], shell: none } }
```

- `writer`, `builder`, `judge`, `decider` stay as the policy words. Each is a preset: one product kind, the grant that kind implies at its widest, and its protocol. Policies and goldens don't change.
- `files`, `validate`, `outcomes`, `sees`, `shell`, `checks` become `with:` keys checked by the preset's schema. They are tighten-only where they touch the grant. `validate` names a pure vocabulary entry (a new kind, like a predicate: files and journal in, problems out). `slices` is today's `validateSlices`.
- What goes away: `END_CHECKS`, `refSkillPrefix`, `writer/pr` and `writer/slice` as refs, the `OUTCOMES` copies, the names in `CAPABILITY_ONLY`/`ONLY`, `readOnly`, `readsRepoAt`, and most of the prose functions.
- The grant is stated neutrally, e.g. `{ writes: own-files, sees: snapshot, shell: read-only, flaiwheel: true, network: false }`. Each harness maps it to its flags or refuses. `claude` produces exactly today's §10.3 table.
- The kernel doesn't change. It reads the product kind and asks the module for the evidence rule, as after c4. The text fill hashes `with.files`, which is in the pinned graph already.

What it costs:
- **A journal schema change**: `outcome.recorded`'s outcome becomes a string checked against the pinned goal's `outcomes`. That is a grammar change, so stop and rule on it (AGENTS.md).
- **Crew keys**: today `judge/security` gets its own crew line through the ref. Without refs, the crew needs another key: the goal name, or the skill.
- **Spec**: §2 (capability, skill), §5 (the module's fields), §10.1, §10.3 (the table becomes derived), §10.6 (skills no longer double as refs), and D3 narrowed to "the product kind and protocol stay code".

## (h) How norn splits the same problem

Read from `/Users/jakubpruszynski/Projects/norn` (a7cea3002): `docs/concepts.md`, `docs/reference.md` (Config, Executors and runners, Steps, Outcomes, What an agent step may do), `packages/pack-sdlc/src/roles.ts`, `packages/kernel/src/model/grant.ts`.

norn already separates the three things the owner named:

| Axis | norn | flaiwheel today |
|---|---|---|
| Executor | `executors: { deep: { harness, model, args } }`, named. `bind:` maps a role, or one `<workflow>.<step>`, to an executor or a fallback list. Three config files, nearest wins: committed `.agents/norn.yaml` over `.agents/norn.local.yaml` over `~/.norn/config.yaml`, so a project can fix its executors. | `staff:` per capability ref; machine override of harness and model; no names, no fallback |
| Runner | follows the step's `attended:` (`runners: { person: herdr, agent: headless }`); it is the backend and presence, not the workspace shape | the workspace shape, fixed per capability; crew `runner` ignored |
| Executor fit | decide checks each executor can hold the step (presence for `attended: person`, a harness that can refuse a tool for a docs-only step) and parks `agent.no_executor` / `no_presence` / `unguarded` before launch | `guarantees` declared, never checked |
| Grant | a **role** is a preset of capability atoms (`code:write\|scratch\|read`, `docs:write`, `exec:any\|checks`, `out:findings\|criteria\|evidence`, `tracker:comment\|label`); the step's `allow:` narrows; the person's `policy.allow`, granted only in the user file, caps it. `grantOf` = role ∩ allow ∩ policy | four fixed tool policies; no narrowing |
| Code levels | three, and `scratch` (QA: change code for the run, reset at `norn done`) is one flaiwheel lacks | two: write (builder), none |
| Enforcement | stated per atom as prevented / detected / advisory; `code:read` is held by a hook on file tools *and* a git snapshot checked at `norn done` and again after the process group is killed | tool flags and a read-only snapshot clone; nothing checked at end |
| Outcome detail | per step, per outcome: `produces: [{ name: pr_body, file: pr.md }, findings, criteria]`; `reads:` names inputs; load refuses a read with no producer on some path; reports are typed (`findings.json`, `criteria.json`) and validated at `norn done` | `END_CHECKS` by ref; `fill: "text"`; decider outcomes hardcoded |

**Where norn is better.** Named executors with fallback and a fit check, executors set per project and committed, outcome detail as config (`produces`/`reads`, with dataflow checked at load), a third code level (`scratch`), and an honest table of what each grant atom actually enforces. All of this matches parts (b), (c) and (d): norn has built the split this exploration proposes.

**Where norn is worse.**
- **Nothing ties a role's atoms to what its outcome claims.** A pack could register a role with `code:write` and `out:findings`, a reviewer that fixes what it reviews, and it would load. flaiwheel's product-kind rule (part c) refuses that combination. norn has no evidence or staleness model to protect, so it doesn't need the rule. flaiwheel does.
- **Produced files are checked for presence, not authorship.** "A file left by an earlier pass counts." flaiwheel hashes the text into evidence, so an approval binds exactly what was written, and a rework makes it stale.
- **Some atoms are words only.** `exec:checks` against `exec:any`, and `tracker:*`, are "advisory" by norn's own table. flaiwheel's `mode: default` actually refuses non-read-only shell for the judge.
- **Binding by `<workflow>.<step>`** ties machine config to step names, the same coupling as flaiwheel's `judge/security` crew line.

**What to take.** norn's executor model (named, bound by role, fallback list, fit check, committed config), its `produces`/`reads` for outcome detail, and `code:scratch` as a seventh valid shape. Make grants role presets with atoms narrowed by the goal, as norn does, but keep flaiwheel's product-kind rule as the load check norn lacks: a preset's atoms must fit its product kind.

## Open questions (for rulings)

1. Is the trust rule, *a decision vouches for X only if its producer couldn't change X*, the stated invariant that fixes the grant from the product kind? If yes, widening a grant is a spec change, never config.
2. Should outcome detail (`files`, `validate`, `outcomes`) move to `with:`, retiring `END_CHECKS` and the `writer/<x>` refs? This also settles the "skill changes what its capability does" spec question: the goal changes it, not the skill.
3. Should narrowing knobs exist in v1 (`shell`, `checks`, `sees`), and may overlays set them under tighten-only merge?
4. Should the decider that reads the repo (the sixth valid shape) be allowed, as `sees: repo` on `decider`?
5. Crew keys once refs go: goal name, skill name, or keep `<cap>/<x>` as a crew-only alias?
6. `StaffLine.runner`: remove it, or make it the runner backend (local, container) and check harness guarantees at load as goal-policies §6 promised?
7. Should the grant become harness-neutral data, with the Claude flags moving entirely into `harness-claude.ts`?
