# Capabilities, taken apart: executor, workspace, grants, product

Status: exploration, 2026-12-06. Not built. It proposes a grammar change (SPEC §2, §4.1, §5, §6, §10.1, §10.3), so it needs owner rulings and an ADR before any code beyond phase 0 (§9). Simulator: `bun docs/wiki/explorations/sim/grants.mjs`.

## Question

The owner, 2026-12-06: a capability "hides and hardcodes a few problems as one. First we have executors being a set of harness, model and runner. Secondly we have grants related to writing or only reading. Thirdly we got expected outcomes like specific file etc. Moreover each aspect should be configurable, not hardcoded in code."

Is a capability one thing or several? If several, which parts can be configured on their own, which are coupled, and what has to stay code?

## Short answer

- **Yes, a capability is a bundle.** `CapabilityModule` (`src/vocab/types.ts`) has 26 fields (22 of its own, plus the 4 every producer declares), and they sort into five concerns (§1). Today only two of them can be configured: the executor (`crew.yaml`) and the method (skills, D1/D2/D10).
- **The bundle has already split in at least four places,** each a workaround for one concern that needed to change on its own (§2): `END_CHECKS` keyed by capability ref (F1), the `judge/security` crew line, the decider's hardcoded outcome list, and the kernel's `producedGoalOf`.
- **"Runner" is two things, and only one of them is staffing** (§3). The **sandbox** (a local folder, a container) belongs to the executor. The **workspace** (the worktree at the branch head, a snapshot at the code's head, the subject folder) can't be staffed: the evidence is keyed on the version the run read. So the workspace is derived from the other concerns and never configured.
- **The concerns are coupled, and that is why the bundles exist** (§4). A product needs a minimum set of grants. The grants decide the workspace. A decision about code can't come from a run that can change that code. These couplings are worth keeping, but as **invariants checked when the config loads**, not as four fixed points.
- **Proposal** (§6):
  - A goal says what it **makes**: one product kind from a closed set, with open params.
  - Its minimum grants and its workspace are **derived** from that.
  - A goal may **add or narrow** grants (`may:`) within the invariants.
  - The crew staffs **goals**: executor = harness, model, sandbox.
  - `rework:` and `apart:` name goals, not capabilities.
  - `by: builder` stays as shorthand for `makes: code`.
- **Checked by simulation** (§7). The simulator derives all four capabilities from `makes:` alone and matches the real modules field by field: tool policy, runner, product, check command, capability-only journal kinds, credentials. It loads 6 configurations that each need a SPEC change today, and refuses 10 unsafe ones, each with the invariant it breaks. Two rows of SPEC §10.3 derive only with a special case. Both look accidental.
- **Cost** (§8): a grammar change across the loader, the journal and crew schemas, the claude harness, the brief and one golden. The kernel step barely changes, since it already gets its evidence rule from a module (plugin seams, c4). A refactor that changes no output can come first, without a ruling (§9).

## 1. What a capability bundles today

Every field of `CapabilityModule`, plus the places outside it that branch on a capability:

| Concern | Today | Configurable today |
|---|---|---|
| **Executor**: who runs it | crew `harness`, `model`; crew `runner`, only one that gives the same guarantees (SPEC §3) | yes, per capability ref (`crew.yaml`, `~/.config/flaiwheel/crew.yaml`) |
| **Workspace**: where it runs, at which version | `runner`, `readsRepoAt`, `readOnly` | no |
| **Grants**: what it may do | `mayChange`; `toolPolicy` (7 fields); `checkCommand`; `ownCommands`; `CAPABILITY_ONLY` (`src/schema/entries.ts`); credentials (`runEnv` in `src/runtime/launch.ts`, keyed on `runner === "worktree"`); the doors list | no (the doors list never) |
| **Product**: what it must leave behind, and how that is judged | `product`, `productIds`, `evidence()`, `endsWith`, `raisesFindings`, `reads` (the view it vouches for), `readingOrder`; `END_CHECKS` by ref (`src/vocab/capabilities/ends/`) | no, except `END_CHECKS`, by adding code |
| **Method**: how it works | `defaultSkill`, `refSkillPrefix`, `with: { skills, do }` | yes (D1, D2, D10) |
| *Text derived from the above* | `evidenceText`, `heldText`, `failedText`, `yourPart`, `finishLines`, `stopHow` | not a concern of its own |

The owner named three concerns. The code shows those three, but the "runner" in the first one splits off a fourth (the workspace, §3). The method is the fifth, and it is already separate: D3 moved "only the method" into skills and kept the rest as code. Inputs (what a run reads of its `on:` goals) follow from the product: a judge reads the diff *because* its findings vouch for a diff. So they are listed under the product.

## 2. Where the bundle has already split

Each item is a place where one concern needed to vary and the bundle made the code route around it.

1. **`writer/slice`, product without grants.** The slicer writes two files under one hash and must pass a table check at `end ok`. Its grants and executor are the writer's. The code had to key a registry by capability *ref* (`END_CHECKS`), against SPEC §2's "a skill never changes what a capability may do". NOTES "Spec questions"; ADR call F1.
2. **`judge/security`, executor without capability.** The `<capability>/<skill>` ref exists so the crew can tell two goals of the same capability apart (SPEC §3: "staffed by its own crew line if one exists"). What the crew really staffs is a goal.
3. **The decider's outcomes, product params in code.** `accept|needs-info|duplicate|wont-fix` sit in `decider.ts` (`ownCommands`, `finishLines`), in the `outcome` command's schema and in the `label` door. A repo that triages into `bug|feature|question` needs a SPEC change.
4. **`producedGoalOf` (`src/kernel/step.ts`), a capability standing in for a goal.** `rework: builder` names a capability, so the kernel searches upstream for the nearest goal that the capability produces, to find which handoff and which evidence the run is for. The rework means a goal, `code`. The capability is a proxy for it.
5. **One write grant, stated three ways.** The writer's `mayChange` says `spec.md only`. Its write tools reach the whole subject folder. The brief says `textFiles(ref)`. All three disagree for `writer/slice`.
6. **Grants written in claude's words.** `toolPolicy` says `restricted`, `bypass`, `Bash(flaiwheel:*)`. A pi harness (plugin-architecture.md §d) would have to work out the intent from claude flags.
7. **A grant decided by the launcher.** Credentials are kept only when `runner === "worktree"` (`runEnv`): a grant that follows from the workspace, written outside the module.
8. **A new point needs a new bundle.** goal-policies.md proposed an `analyst` (it reads the code and writes a report). In the current model that is a fifth capability and a SPEC change.
9. **A grant with no field.** The builder's MCP servers are outward effects that go through no door (NOTES, "Spec questions"). No field exists to say whether a run gets them.

## 3. "Runner" is two things

SPEC §3 lets a crew line set `runner` only "to one that gives the same guarantees". That sentence hides the split:

| | Sandbox | Workspace |
|---|---|---|
| What it is | the isolation a run executes in: a local process, a container, a VM; its network and filesystem guarantees | which tree the run sees, at which version, and whether it is writable: the worktree at `story/<s>`'s head, a snapshot at the code's head, a snapshot at the base, the subject folder |
| Who decides | staffing: the crew, per machine | the product and the grants |
| Why | a container is a better guarantee than a local folder, not a different job | a judge's evidence says "no blocking finding at diff D". That is true only if the run read D, and D couldn't move under it. A judge put in the builder's worktree would vouch for a moving tree it can also edit |

So the executor is **harness + model + sandbox**. The workspace leaves the crew and is derived (invariant I6). goal-policies.md §6 already sketched `runners: { sandbox: { kind: container, network: off } }` in the crew. That is the sandbox half.

## 4. Why they were bundled: the couplings

The four capabilities weren't arbitrary. Each is the one point that satisfies these couplings for its product with the fewest grants:

- **C1, product → minimum grants.** Code needs a write to the branch. Files need a write to those files. Findings need `finding`/`resolve` and a view of the repo. A choice needs `outcome`.
- **C2, grants → workspace.** A run that writes the repo gets its own worktree. A run that reads it and writes nothing gets a separate, read-only snapshot with no remote. Any other run gets the subject folder.
- **C3, product → workspace version.** Findings vouch for the diff at the code's head, so the snapshot is at that head. A spec is about the base, so the writer's snapshot is at the base. The kernel's staleness rule depends on this.
- **C4, grants ↔ grants.** Write plus checks lets a run execute anything in two allowed steps: write `x.test.ts`, then run the tests (probe X2, D9). Bypass can write anywhere the user can, so no read-only promise survives it.
- **C5, executor ↔ grants.** A harness compiles every grant or refuses to staff the run (SPEC §10.3). A sandbox gives at least the workspace's guarantees. `apart` constrains the executors of two goals.

This explains the simulator's part 1: a derivation reproduces the four because they were always derivations, just never written as one. It also answers "make everything configurable". Configure the points freely, but keep C1–C5 as code, since they are what make the evidence true.

## 5. Options

| | Shape | For | Against |
|---|---|---|---|
| **O0** | four bundles in code (today) | smallest surface; every invariant holds by construction | each variation is a SPEC change; §2's workarounds keep growing |
| **O1** | bundles as data: a `capabilities:` section in config, with the four built in as defaults; `by:` names one | least change: `by:`, the journal and the crew stay as they are | still one bundle per name. A repo copies a whole bundle to change one field, and each bundle still has to be checked against C1–C5 |
| **O2** | three named parts per goal: `by: { executor: x, grants: y, makes: z }` | fully orthogonal | most combinations break C1–C4. It states things that could be derived. The executor ends up in the policy file instead of the crew. `rework:` still needs one name for the whole producer |
| **O3** | product first: the goal says what it `makes:`; minimum grants and workspace are derived; `may:` adds or narrows within the invariants; the crew staffs goals | least privilege by default; invalid combinations are refused with a reason; each concern lives with its owner (policy: product and grants; crew: executor); harness-neutral | a grammar change; a new closed vocabulary (product kinds); `explain` must show the derived grants, or they become invisible |

**Lean: O3, with `by: <capability>` kept as shorthand** (`by: builder` ≡ `makes: code`). Existing policies and most goldens then stay byte-identical.

## 6. The proposal (O3)

### Policy: a goal says what it makes

```yaml
goals:
  spec:
    makes: { files: [spec.md, slices.json], check: slices }   # today writer/slice + END_CHECKS
    with: { skills: [flaiwheel-slice] }
  code:   { makes: code, on: [spec] }
  tests:  { run: tests, on: [code], rework: code }             # rework names the goal to make again
  review: { makes: findings, on: [code], needs: [tests], rework: code }
  review-security:
    makes: findings
    on: [code]
    with: { skills: [review-security] }
    rework: code
  docs:                                                         # a docs-only builder: no bypass, writes docs/** only
    makes: code
    may: { exec: inspect, config: isolated, paths: ["docs/**"] }
```

```yaml
# triage with the repo's own outcomes
goals:
  triaged:  { makes: { choice: [bug, feature, question] } }
  labelled: { door: label, on: [triaged] }
```

`makes:` replaces `by:` as the agent producer word: still exactly one producer per goal. `with: { skills, do }` is unchanged. The simulator writes `makes` as `{ kind, …params }`.

### Product kinds: closed, with open params

A product kind is a vocabulary entry, like a door. Its evidence rule stays pure code, because the kernel must stay pure (SPEC §7). A policy picks a kind and fills in its params; a new kind is a new entry.

| Kind | Params | Product (id) | Evidence | Minimum grants | Agent commands, journal kinds |
|---|---|---|---|---|---|
| `code` | — | code (diff, tree) | ok iff the branch has a diff against the base | write the worktree | — |
| `files` | `files` (default `[spec.md]`), `check` (an end-check entry) | text (one sha256 over the files) | ok iff every file is written and the check passes | write the subject folder; read the repo at the base | — |
| `findings` | `blocking` (open) | decision (its evidence) | ok iff no blocking finding is open at the diff it read | read the repo at the code's head, write nothing | `finding`, `resolve`; `finding.*` |
| `choice` | the list of values (default today's four) | decision (the value) | ok iff one value is recorded | none | `outcome`; `outcome.recorded` |

These are SPEC §7.4's four evidence rules, named and parametrised. `END_CHECKS` becomes `files.check`, and the decider's list becomes `choice`'s param. Both closes F1 and removes its Spec question. Products and views (SPEC §5) are unchanged, so the loader's `on:`-kind and rework checks keep working as they are.

### Grants: harness-neutral words

| Word | Values | Default |
|---|---|---|
| `write` | `none` · `subject` · `worktree` | from the product |
| `paths` | globs that narrow `write` | everything in scope |
| `read` | `repo@base` · `repo@head` · `subject` (the run's inputs and skills: always) | from the product |
| `exec` | `inspect` (read-only commands) · `checks` (+ the repo's check commands) · `any` | from the product |
| `config` | `isolated` (no repo CLAUDE.md, settings, hooks, skills) · `repo` | `isolated`, `repo` for `code` |
| `credentials` | yes · no | yes only for `exec: any` in its own worktree |

There is deliberately **no word for an outward effect**. I1 is enforced by the word being missing, not by a rule. MCP servers are open question 6.

The claude harness compiles these words to today's `toolPolicy` flags: `restricted`, `mode`, `tools`, `allow`, `deny`, `--add-dir`, path rules, check rules, and the doors list on top. Another harness compiles them to its own flags or refuses to staff the goal. The simulator's `compileClaude` is that mapping.

### Workspace: derived

| Grants | Workspace |
|---|---|
| `write: worktree` | the subject's worktree at `story/<s>` |
| `write: none` and `read: repo@head` | a read-only snapshot at the code's head, with no remote |
| otherwise | the subject folder, plus a read-only snapshot at the base or the head if `read` names one |

### Executor: the crew staffs goals

```yaml
# .flaiwheel/crew.yaml
staff:
  default: { harness: claude, model: sonnet }
  makes:   { code: { model: opus } }                         # by product kind
  goals:   { review-security: { model: opus } }              # by goal: replaces judge/security
sandboxes:
  box: { kind: container, image: ghcr.io/acme/agent, network: off }
apart:
  - [code, review]                                           # goals, not capabilities
```

A goal's line is merged in order: `default`, then its `makes:` kind, then its own goal line. The per-machine override may change `harness`, `model` and `sandbox`, nothing else. `apart` is checked at load on staffing, and again on provenance when evidence is recorded (goal-policies.md §6: "provenance makes demands checkable").

### Invariants: the floor, in code

| # | Invariant | Source today |
|---|---|---|
| I1 | No run gets an outward effect: there is no grant word for one, and the doors list is denied on every harness | SPEC §8, §10.3 |
| I2 | `write` and `exec: checks` never together: a check would run what the run wrote | §10.3; `policyArgs` throws today; probe X2 |
| I3 | `exec: any` only with `write: worktree`: bypass can write anywhere, so no read-only promise holds | §10.1, §10.3 |
| I4 | Credentials only with `exec: any` in its own worktree | §10.3 (env dropped for non-builders) |
| I5 | No producer vouches for a version it can change: a decision about code comes from a run that can't write the worktree | goal-policies.md §6 ("judge needs read-only") |
| I6 | The workspace is derived, never configured: evidence is keyed on the version the run read | §5 views, §7 staleness |
| I7 | The product's minimum grants survive the goal's `may:` | C1 |
| I8 | The harness compiles every grant; the sandbox gives the workspace's guarantees | §10.3 "or refuses to staff" |
| I9 | `apart` holds over goals' executors | §3 `apart` |
| I10 | Grants are read from the repo's checkout at the base, never the subject's branch; overlays only narrow them; the machine override can't touch them | §4.2 (overlays tighten), §10.6 (skills from the base checkout) |

### What `explain` shows

For each `makes:` goal: the kind and its params, the derived grants, every `may:` change marked *looser* or *tighter* than the minimum, the workspace, and the executor with the line it came from. The `explain` output in GOLDENS 15 changes; nothing else in it needs to.

## 7. What the simulator shows

`docs/wiki/explorations/sim/grants.mjs` imports the real capability modules and `CAPABILITY_ONLY`. It exits non-zero on any mismatch or unexpected result.

**Part 1: today's four, derived from `makes:` alone.** All four match the real modules on every field compared: `restricted`, `mode`, `tools`, `allow`, `deny`, `reads`, `checks`, product kind and ids, runner, `readOnly`, `readsRepoAt`, `checkCommand`, capability-only journal kinds, credentials.

Two rules in the derivation exist only to match one row of SPEC §10.3. Both look accidental:
- The builder's `reads` is `[subject, plugin]`, with no `inputs`. Under `--dangerously-skip-permissions`, an `--add-dir` gives nothing that a tool call needs, so the list looks inert there. That needs confirming against Claude Code before it is dropped.
- A run that writes nothing reads `run` in a snapshot (the judge) but `inputs` and `plugin` in the subject folder (the decider): one grant written two ways. Both are safe. A derivation would pick one.

**Part 2: candidates.**

| Loads (each needs a SPEC change today) | Refused (invariant) |
|---|---|
| slicer: two files under one hash, checked at `end ok` | reviewer that fixes nits itself (I5, and I2) |
| triage into the repo's own outcomes | writer that runs the tests (I2) |
| security review on its own executor | builder without bypass but with the checks (I2) |
| analyst: reads the code at head, writes `report.md` | judge staffed in the builder's worktree (I6) |
| triage that reads the code at the base | judge in bypass (I3) |
| docs-only builder: no bypass, `docs/**` only, commits through allowed `git add`/`git commit` (warned: a commit runs the repo's git hooks) | a run that pushes (I1: no such word) |
| | judge with credentials (I4) |
| | spec staffed on a harness without path-scoped writes (I8) |
| | code and review on one model family (I9) |
| | a `choice` given a `files` param (unknown param) |

The docs-only builder is the most interesting new point. It is a builder narrowed in every direction (isolated config, no bypass, one folder), and it can't exist today. It also shows the limit of the warnings: `git commit` runs whatever hooks the repo configured, so a narrowed builder is only as narrow as its hooks.

## 8. What changes where

| Area | Change | Grammar change (AGENTS.md: stop and write it in NOTES.md) |
|---|---|---|
| SPEC §2 words | `capability` goes, or stays as a name for the four shorthands. New: `executor`, `grant`, `workspace`; `makes` as a grammar word. Not `outcome`: that is already the decider's word (`flaiwheel outcome`, `outcome.recorded`) | yes |
| §4.1 grammar | `makes:` and `may:` on a goal; `rework:` names a goal; `by: <capability>` as shorthand | yes |
| §5 vocabulary | product kinds replace capability modules; end checks are entries named by `files.check` | yes |
| §6 journal | `run.planned.capability` gives way to the goal it already carries, plus the derived grants in the pinned graph; `run.started` records the executor and sandbox (provenance); `CAPABILITY_ONLY` becomes the kinds the run's product allows | yes |
| kernel | `producedGoalOf` reduces to "the goal named"; `record_evidence` asks the product kind instead of the capability module (the same shape as c4); `rejectionRework` names the `on:` target goal | yes, small |
| loader | derivation, the invariants, crew by goal and kind, `apart` over goals | — |
| claude harness | compiles grants instead of reading `toolPolicy`; the scripted harness's `agents.json` is keyed by goal | — |
| brief, inputs, hooks | `finishLines`, `stopHow`, `yourPart`, `readingOrder` move to the product kinds and read the grants (allowed commands) | — |
| goldens | 15's `explain` block changes; the rest stay byte-identical with the `by:` shorthand | — |

The pinned graph carries `makes:` and `may:`, so the grants are pinned with it. The crew stays unpinned, as ruled (call K), and is recorded as provenance.

## 9. A path

- **Phase 0, no ruling (a pure refactor, like `refactor/plugin-seams`).** Split `CapabilityModule` into a product kind, a grant set and the derivation. The four modules become `derive(makes)`, and the claude harness compiles grant sets. A unit test holds SPEC §10.3's table (the simulator's part 1). CLI output, journal, briefs and goldens stay byte-identical. The two accidental rules either stay, marked as such, or wait for question 8.
- **Phase 1, ruling: `makes:` with params.** `END_CHECKS` and the decider's list become params. This closes F1 and its Spec question.
- **Phase 2, ruling: goals, not capabilities, in `rework:`, `apart:` and the crew.** The `<capability>/<skill>` ref goes.
- **Phase 3, ruling: `may:`.** Additions and narrowings within I1–I10, plus crew sandboxes.

## 10. Open questions for the owner

1. **The word.** Should `makes:` replace `by:`, or should `by:` take a product? Keep `by: builder` as shorthand for good, or for one migration?
2. **May a repo loosen past the minimum grants**, within the invariants? Lean: yes, because the owner writes the policy and `explain` marks it *looser*. Overlays only narrow (I10).
3. **The crew key.** By goal, by product kind, or both (as proposed)?
4. **Findings and the checks.** Should `findings` keep `exec: checks` by default? D9 recorded the cost.
5. **Credentials for `code`.** The doors push, so a builder needs no forge credentials. It may need private package registries. Lean: a grant, on by default for `code`, so behaviour doesn't change.
6. **MCP servers as a grant** (`mcp: none | repo`). This would answer the builder's MCP Spec question.
7. **The word "capability".** Keep it as the name of a derived grant set (`explain`: "capability: write worktree, exec any"), or drop it?
8. **The two accidental rules** (§7). One `reads` rule for runs that write nothing; is the builder's `--add-dir` needed under bypass?

## What this doesn't change

The kernel stays pure, and its evidence rules stay code. Doors make every outward effect. Graphs are pinned. Skills carry the method and never grants. The guards are still best-effort against mistakes, not a security boundary (SPEC §10.5). What changes is that the four capabilities stop being the only four points: they become the minimum points of a space whose rules are written down.
