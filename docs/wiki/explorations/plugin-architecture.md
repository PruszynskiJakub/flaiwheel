# Plugin architecture: a closed core with open edges

Status: **open proposal, not built.** It needs an ADR and owner rulings first: SPEC §14 assumes every vocabulary entry is in the tree ("a new vocabulary entry is a new file in `vocab/` and a line in its registry"). The seam analysis and refactor behind it (branch `refactor/plugin-seams`, merged as 964456d, chunks c1–c5) were done on the code before the SPEC v1 rebuild; that version of this page, with the per-chunk table, is in git history (this file before 2026-12-14).

## Question

Can someone outside this repo add a harness, a tracker, an action or a wait to flaiwheel without editing its core? And would an extension model like the pi coding agent's be the way to open it?

## Short answer

- **The shape is right, and the rebuild kept it.** The kernel is pure and `test/unit/purity.test.ts` proves it; the journal is the only truth; the graph is pinned in `issue.started`; a vocabulary entry is a pure half, an IO half and a registry line (`src/vocab/<kind>/<name>.ts`, `<name>.io.ts`, `index.ts` / `index.io.ts`); trackers, forges, remotes and harnesses are found through `src/adapters/registry.ts`, never by name in the runtime; an action's receipt id comes from its module's declaration, not from its name in the kernel (`test/unit/kernel-receipts.test.ts`).
- **pi's extension model does not fit wholesale.** Its extensions are in-process code that hooks about 40 lifecycle events and can change what happens at each one. flaiwheel's step is a pure function of the journal and the pinned graph. Hooks into it would make the step depend on code that is not pinned, and authority would come from code that reads tool calls, not from the tool policy and the runner.
- **What could fit: a closed core with open edges.** Packages that add vocabulary entries, harnesses, trackers, forges and skills, pinned by name, version and hash in `issue.started`, with no event bus into the kernel.

## The pi coding agent's extension model

From its documentation, read for this exploration:

- **Extensions are in-process TypeScript**, loaded from `~/.pi/agent/extensions` (global) and `.pi/extensions` (project). No build step.
- **About 40 lifecycle events.** Handlers are chained, and each can transform what passes through. A `tool_call` handler can block the call.
- **Registration calls** (`registerTool`, `registerCommand`, `registerProvider`) add tools, slash commands and model providers.
- **pi packages** come from npm or git with a `pi` manifest; one package can bundle extensions, skills, prompts and themes.
- **No sandbox.** An extension runs with the agent's full rights; project-local extensions run only in a project the user trusts.
- **No stated versioning policy** for the extension API.

| Topic | pi | flaiwheel | Conflict |
|---|---|---|---|
| What an extension touches | the live loop: any event, chained transforms | vocabulary entries the kernel reads as data; IO halves the runtime calls at fixed points (a wait's reader, an action's effect) | A transform on the step makes it depend on code outside the journal and the pinned graph: no longer pure and repeatable (SPEC §7). |
| When it is read | every session, from disk | the graph is pinned in `issue.started`; a change waits for `policy migrate` | An extension changed mid-issue would change a running issue's behaviour unseen, which pinning exists to stop. |
| Authority over tools | a `tool_call` handler blocks calls by reading them | one tool policy as data, mapped by the harness, and the runner (a copy with no remote); never a parse of shell text, no hook on tool calls (SPEC §10.3, §10.6) | A blocking handler is a parse of the call's text, which [runs-skills-briefs.md](../decisions/runs-skills-briefs.md) D9 rejects. |
| What may grow | anything | the vocabulary kinds of SPEC §5; journal kinds are closed | SPEC §1's "not in v1" list must not be decided by accident; an open event bus would let a package decide it. |
| Record | no strict schema an extension must write through | strict schemas, unknown keys invalid (SPEC §6) | A package that needs to record something must use an existing kind or ask for a grammar change. |
| Trust | project trust, no sandbox | the same in effect (SPEC §10.4: guards against mistakes, not a hostile agent) | None; flaiwheel would need the same trust step for project-local packages. |

So pi is a good model for **distribution and discovery** (one package, several kinds of content) and the wrong model for **reach**.

## Proposal: closed core, open edges

**Closed core** (only an ADR changes it): the kernel and its fixed behaviour (SPEC §7), the goal grammar (§4.1), the journal kinds and schemas (§6), the one tool policy (§10.3), where a goal runs (the worktree for `make: $code`, a copy otherwise).

**Open edges**, each with the interface it has today:

| Edge | Interface |
|---|---|
| harness | `src/adapters/harness.ts` and its traits; maps the tool policy to its own flags, or is not available as an executor |
| tracker, forge, remote | `src/adapters/tracker.ts`, `forge.ts`, `remote.ts`, by `repo.yaml` `kind` |
| action | `ActionModule` (`src/vocab/types.ts`) and its IO half (`src/vocab/context.io.ts`) |
| wait | `WaitModule` and its IO half |
| starts | `StartsModule` |
| delivered file | `DeliveredModule`: a file's shape, its validation and the journal entries it becomes |
| skill | a skill folder the harness loads natively; flaiwheel only hints its name (SPEC §10.5) |

**Packages.** A folder with a manifest listing what it adds, by edge. IO halves are code behind the same interfaces as the built-ins.

**Discovery.** Built-in first, then the home's `.flaiwheel/`. A name found nowhere is a load error (SPEC §4.2). A user-level folder would reopen what [goals-and-executors.md](../decisions/goals-and-executors.md) H18 closed for executors (a per-machine swap nobody reviews).

**Pinning.** `issue.started` records each package the graph uses, by name, version and hash. A tick that finds a different hash refuses the issue until the owner runs `policy migrate`. A new field in `issue.started` is a grammar change.

**No event bus into the kernel.** A package never gets a hook in `step`, a transform on moves, or a handler on tool calls. The purity test would scan package pure halves as it scans `src/vocab/`.

**First concrete use: a pi harness** (`{ harness: pi, model: … }`), mapping the tool policy onto pi through a shipped pi extension. Caveat: in pi that is a `tool_call` handler, so its guarantees are those of a parse; the copy with no remote is still what holds.

## Open questions (for an ADR)

1. Does SPEC §14's "a new file in `vocab/`" become "in `vocab/` or in a package", with §5's "adding one changes neither the decider nor the runtime core" as the test a package must pass?
2. Pinning: a new `issue.started` field, or a separate entry kind? Either is a grammar change.
3. What is hashed: the manifest, every file, or the IO halves only? A wait's reader changing changes what is observed, but not the graph.
4. Trust: is a `.flaiwheel/` package trusted because policies from the same checkout already are, or does it need an owner step?
5. May a package add a delivered-file kind, which decides which journal entries a file becomes?
6. Which of `src/vocab/types.ts` and `src/adapters/*.ts` become a stated contract, and how a package says which version it was written for.
7. In-process IO halves, or behind a process boundary (so a crashing action is an action failure, not a crashed tick)?
8. Is a pi harness worth building after v1, and does a `tool_call` handler count as the harness mapping the tool policy?
