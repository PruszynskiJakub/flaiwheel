# Plugin architecture: seams, pi, and open edges

Status: analysis and refactor done; proposal not built. Parts (a) and (b) describe code on branch `refactor/plugin-seams` (commits ed9e71b to 0dfa611, on top of 7ab2da6), a pure refactor: no CLI output, journal entry, brief or input file changed, goldens and brief snapshots untouched. Part (d) is a proposal only. It needs an ADR and owner rulings before any of it is built: SPEC §14 assumes vocabulary is in the tree ("a new vocabulary entry is a new file in `vocab/` and a line in its registry"). The readings taken along the way are in [NOTES.md](../../../NOTES.md) under "Refactor: plugin seams (refactor/plugin-seams)".

## Question

Can someone outside this repo add a harness, a tracker, a door or an observation to flaiwheel without editing its core? If not, where does the core still name the things it should only look up? And would an extension model like the pi coding agent's be the way to open it?

## Short answer

- **The shape was already right.** The kernel is pure and a test proves it, the journal is the only truth, the graph is pinned when a subject starts, and a vocabulary entry is a declaration, an IO half and a registry line. Fan-out went in with zero kernel branches.
- **Five places still named entries instead of looking them up.** The tracker, forge and remote; harness names in the runtime; door names in the kernel; capability names in the kernel's evidence rule; capability names in the brief, the inputs and the hooks. Chunks c1–c5 on this branch close all five. `src/kernel` now has no door or capability name as a string literal, and two unit tests keep it that way.
- **pi's extension model does not fit wholesale.** Its extensions are in-process code that hooks ~40 lifecycle events and can change what happens at each one. flaiwheel's step is a pure function of the journal and the pinned graph. Hooks into it would make the step depend on code that is not pinned, and authority would come from code that reads tool calls, not from the capability and its runner.
- **What could fit: a closed core with open edges.** Packages that add vocabulary entries, harnesses, trackers, forges and skills. They would be found the way skills are found, and pinned by name, version and hash in `subject.started`. A changed package would be refused until `policy migrate`, and no package would get an event bus into the kernel. Not built. It needs an ADR and the rulings listed at the end.

## (a) What was strong

| Property | Where | Why it matters for extension |
|---|---|---|
| Pure kernel, proved by a test | `src/kernel/`, `src/loader/`, pure halves of `src/vocab/`; `test/unit/purity.test.ts` scans imports | An added entry can't add IO to the step without the test failing. The step stays a function: journal + pinned graph + `now` → actions. |
| The journal is the truth | `src/journal/`, strict schemas (SPEC §6) | Nothing an entry does is real until it is a journal line. Kinds are closed and unknown keys are invalid, so an entry can't invent state the kernel half-reads. |
| Pinned graph | `subject.started.data.graph`, `policy.migrated` | A policy file edited mid-subject changes nothing until the owner migrates. The same rule can pin anything else the step depends on. |
| Vocabulary = declaration + IO half + registry line | `src/vocab/<kind>/<name>.ts`, `<name>.io.ts`, `index.ts` / `index.io.ts` | Each kind already has a fixed interface (`src/vocab/types.ts`). An entry is data the kernel reads and effects the runtime calls. |
| Fan-out with zero kernel branches | [fanout-experiment.md](fanout-experiment.md) | A whole feature (one trigger, two doors, three observations, an end check) went in as vocabulary plus general rules. That is the strongest evidence that the vocabulary interfaces are real. |

## (b) Five seams, and how c1–c5 closed them

A seam here is a place where code outside a vocabulary entry or adapter branches on its name, so adding one means editing that code too.

| # | Seam (before) | Chunk | What changed | Files | Test |
|---|---|---|---|---|---|
| 1 | Tracker, forge and remote were concrete local classes reached through `src/runtime/context.ts`, and the vocabulary's IO halves imported `src/runtime/` for their context and effect types | c1, ed9e71b | `Tracker`, `Forge` and `Remote` interfaces. A registry keyed by `repo.yaml` `kind` (`TRACKERS`, `FORGES`, `repoAdapters`). The door effect, sensor and context contracts moved from `src/runtime/effects.ts` and `context.ts` into `src/vocab/context.io.ts`, which the IO halves now import | `src/adapters/{tracker,forge,remote,registry}.ts`, `src/vocab/context.io.ts`, every `src/vocab/**/*.io.ts`, `src/runtime/{context,effects,sensors,world}.ts` | `test/unit/adapters-registry.test.ts`, `test/integration/adapters.test.ts`, a new purity test: no vocab file, pure or IO half, imports `src/runtime` |
| 2 | The runtime chose and handled harnesses by name: `harness === "claude"` in launch, tick and ended; `HARNESSES` hardcoded in the schema | c2, 2de0066 | Each harness declares its traits (`HARNESS_TRAITS`: `detached`, `skills`). `HARNESS_REGISTRY` adds how it is built. The runtime asks `isDetached`, `skillModeOf` and `harnessEntry`. The schema derives `HARNESSES` from the traits | `src/adapters/{harness,registry}.ts`, `src/runtime/{launch,tick,ended}.ts`, `src/schema/files.ts` | `test/unit/harness-registry.test.ts` |
| 3 | The kernel named doors: `productOf` in `src/kernel/products.ts` hardcoded `open-pr` → `head` and `update-branch` → `base` as receipt ids; `status` and `why` had door texts inline | c3, 9ee6d6e | `DoorModule.receiptVersion` (absent: the `door.finished` id), read by `receiptId`. `describe` and `verb` are door declarations | `src/kernel/products.ts`, `src/vocab/doors/{open-pr,update-branch,mark-ready,label}.ts`, `src/vocab/types.ts`, `src/runtime/{status,why}.ts` | `test/unit/kernel-receipts.test.ts` (the table, and no kernel file has a door name as a literal) |
| 4 | The kernel's `record_evidence` (`src/kernel/step.ts`) switched on `writer`/`builder`/`judge`/`decider` for SPEC §7.4's evidence table; runtime text views switched on them too | c4, 0930fcd | `CapabilityModule.evidence(run: RunEnded) → EvidenceRule`, with the kernel answering the lookups from the journal. The text views are module functions: `evidenceText`, `heldText`, `failedText`, `yourPart` | `src/kernel/step.ts`, `src/vocab/capabilities/{writer,builder,judge,decider,evidence}.ts`, `src/vocab/types.ts`, `src/runtime/{status,summary,why}.ts` | `test/unit/capability-modules.test.ts` (the tables, and no caller has a capability name as a literal) |
| 5 | The brief, the input files and the hook wiring switched on capability names: own commands, whether `check` is offered, the reading order, How to end, the Stop hook's line, the default-skill prefix | c5, 0dfa611 | Declared per capability: `ownCommands`, `checkCommand`, `raisesFindings`, `readingOrder`, `finishLines`, `stopHow`, `refSkillPrefix`. The runtime, loader and adapters dispatch through the registry | `src/runtime/{brief,inputs,migrate}.ts`, `src/adapters/run-hooks.ts`, `src/loader/{skills,explain}.ts`, `src/vocab/capabilities/*.ts`, `src/vocab/types.ts` | `test/unit/capability-modules.test.ts` (extended) |

Whole branch: 76 files, +1417 −503. Kernel and loader: 4 files, +27 −33 (`src/kernel/{products,step}.ts`, `src/loader/{explain,skills}.ts`). It removes names and adds no grammar. `bun test` went from 640 tests before the branch (649 after c1) to 752 after c5; the added tests are registry, table and purity tests, plus one adapters integration file in c1.

Left as is, on purpose:
- **The remote has no kind.** `repo.yaml` says `remote: <name>`, so `repoAdapters` builds `LocalRemote` directly. A kind would be a `repo.yaml` schema change, outside a pure refactor.
- **The capability set is closed.** The four capabilities are SPEC §1 and §10.3 (tool policy per capability). Their behaviour now sits in their modules, but adding a fifth is a SPEC change, not a registry line.
- **The tool policy's mapping to flags stays in each harness** (`src/adapters/harness-claude.ts`), as SPEC §10.3 says: "another harness maps it to its own or refuses to staff the capability."

## (c) Comparison: the pi coding agent's extension model

pi's coding agent is extended this way (from its documentation, read for this exploration):

- **Extensions are in-process TypeScript**, loaded by jiti from `~/.pi/agent/extensions` (global) and `.pi/extensions` (project). No build step.
- **About 40 lifecycle events.** Handlers are chained, and each can transform what passes through. A `tool_call` handler can block the call.
- **Registration calls:** `registerTool`, `registerCommand`, `registerProvider` add tools, slash commands and model providers.
- **pi packages** come from npm or git and carry a `pi` manifest. One package can bundle extensions, skills, prompts and themes.
- **No sandbox.** An extension runs with the agent's full rights. Project trust is the mitigation: project-local extensions run only in a project the user trusts.
- **No stated versioning policy** for the extension API was found.

| Topic | pi | flaiwheel | Conflict |
|---|---|---|---|
| What an extension touches | the live loop: any event, chained transforms | vocabulary entries the kernel reads as data; IO halves the runtime calls at fixed points (sensor, door effect) | A transform on the step makes the step depend on code outside the journal and the pinned graph. It stops being pure and repeatable (SPEC §7: "no IO, no clock, no environment"). |
| When it is read | every session, from disk | the graph is pinned in `subject.started`; a change waits for `policy migrate` | An extension changed mid-subject would change a running subject's behaviour unseen, which pinning exists to stop. |
| Authority over tools | a `tool_call` handler blocks calls by reading them | the capability's tool policy as data, mapped by the harness, and the runner (SPEC §10.3: "never by parsing shell text"; §10.8: "There is no hook on tool calls") | A blocking handler is a parse of the call's text. SPEC rejects it because a prefix rule misses `sh -c` and every allowed interpreter (the probe of 2026-12-05). |
| What may grow | anything: tools, commands, providers, events | the vocabulary kinds in SPEC §5; journal kinds are closed; the four capabilities and the doors list are fixed | SPEC §1: fan-out, always-on policies, named approvers and the rest "must not [be decided] by accident". An open event bus would let a package decide them. |
| Record | no closed, strict schema an extension must write through was found | strict schemas, unknown keys invalid, written only by its author's entry point (SPEC §6, §10.5) | A package that needs to record something must use an existing kind or ask for a grammar change. It can't add a field. |
| Trust | project trust, no sandbox | the same in effect (SPEC §10.5: guards are against mistakes, not a hostile agent) | No conflict. flaiwheel would need the same trust step for project-local packages. |
| Versioning | none stated | `v: 1` on every entry; pinned hashes for skills (`run.started.skills`) | flaiwheel already pins what a run used. pi gives no model to copy here. |

So pi is a good model for **distribution and discovery** (one package, several kinds of content, global and project folders). It is the wrong model for **reach**: flaiwheel's invariants say where an addition may plug in, and pi's events reach everywhere.

## (d) Proposal, not built: closed core, open edges

**Closed core** (only an ADR changes it): the kernel and its fixed behaviour (SPEC §7), the goal grammar (§4.1), the journal kinds and their schemas (§6), the four capabilities and their tool policies (§10.3), the doors list (§10.3).

**Open edges**, each with the interface it already has after c1–c5:

| Edge | Interface today |
|---|---|
| harness | `Harness` + `HarnessTraits` (`src/adapters/harness.ts`), maps the tool policy to its own flags or refuses |
| tracker | `Tracker` (`src/adapters/tracker.ts`), by `repo.yaml` `tracker.kind` |
| forge, remote | `Forge`, `Remote` (`src/adapters/forge.ts`, `remote.ts`) |
| door | `DoorModule` + `DoorEffect` (`src/vocab/types.ts`, `context.io.ts`) |
| observation | `ObservationModule` + `Sensor` |
| trigger | `TriggerModule` |
| predicate | pure module, args over the journal |
| skill | a skill folder (SPEC §10.6), already found and pinned |

**Packages.** One package is a folder with a manifest that lists what it adds, by edge. Entries are declarative where the edge allows it (a predicate's pure half, a door's params schema, key and receipt version). IO halves are code behind the same interfaces as the built-ins.

**Discovery, like skills.** Built-in first, then `.flaiwheel/` in the repo's checkout, then `~/.config/flaiwheel/`. That is the order skills use today, plus a user folder. A name found nowhere is a load error (SPEC §4.2).

**Pinning.** `subject.started` records each package the graph uses, by name, version and hash, the way `run.started.skills` already records each skill's name and hash. A tick that finds a different hash for a pinned package refuses the subject until the owner runs `policy migrate`, as for a changed graph today. This needs a new field in `subject.started`'s schema, which is a grammar change.

**No event bus into the kernel.** A package adds entries the kernel reads as data. It never gets a hook in `step`, a transform on actions, or a handler on tool calls. The purity test would scan package pure halves the same way it scans `src/vocab/`.

**First concrete use: a pi harness.** A harness entry that starts pi with the brief and maps each capability's tool policy (`restricted`, `mode`, `tools`, `allow`, `deny`, `reads`, `checks`) onto pi. A shipped pi extension would carry out the deny rules and the doors list inside pi. That is the harness mapping the tool policy to its own mechanism, as SPEC §10.3 allows. The policy is still flaiwheel's data, and a field pi can't carry means the harness refuses to staff that capability. One caveat: in pi that mechanism is a `tool_call` handler, so its guarantees are those of a parse. The runner (read-only snapshot, no remote, dropped credentials) is still what holds.

### Open questions (for an ADR and owner rulings)

1. Does SPEC §14's "a new vocabulary entry is a new file in `vocab/`" become "in `vocab/` or in a package"? And does §5's "adding one changes neither the kernel nor the runtime core" become the test a package must pass?
2. Pinning: a new `subject.started` field (name, version, hash per package), or a separate entry kind? Either is a grammar change.
3. What is hashed: the manifest, every file, or the IO halves only? A sensor's code changing changes what is observed, but not the graph.
4. Trust: is a `.flaiwheel/` package trusted because policies from the same checkout already are, or does it need an owner step, like pi's project trust?
5. May a package add a capability ref's end check (`END_CHECKS`)? That is the `writer/slice` question from the fan-out ADR (F-rulings), a skill changing what its capability does (SPEC §2).
6. Versioning of the edge interfaces: which of `src/vocab/types.ts` and `src/adapters/*.ts` become a stated contract, and how a package says which version it was written for.
7. Does a package's IO half run in-process, like pi's, or behind a process boundary? In-process is simpler. A boundary would make a crashing door or sensor a door failure rather than a crashed tick.
8. Is a pi harness worth building after v1, and does a `tool_call` handler count as "the harness maps it to its own" under SPEC §10.3, given §10.8's "no hook on tool calls" for claude?
