# flaiwheel prototype

This folder is the frozen record of the first build (repo `../flaiwheel`; its code was not migrated, so the commands and paths below are that repo's): [SPEC.md](SPEC.md), [FANOUT.md](FANOUT.md), [NOTES.md](NOTES.md), and [live-run/](live-run/README.md), five live runs with real claude agents. The rest of this page is the prototype's own README.

A working, offline prototype of [SPEC.md](SPEC.md): code runs the outer loop (which run comes next, with which role, brief and limits), agents run the inner loop, doors guard every exit, and a policy holds rules, gates and limits but never a route. Decisions taken where the spec leaves room are in [NOTES.md](NOTES.md).

## How to run

Needs Bun 1.3 or newer.

```sh
bun install
bun test                              # everything: unit, integration, golden
bunx tsc --noEmit                     # strict type check
bun test test/golden                  # only the golden black-box scenarios
UPDATE_GOLDEN=1 bun test test/golden  # rewrite the expected golden files
```

To drive it by hand, make a target repo with a `flaiwheel.json` (SPEC §3), an `issues/` folder of local issues and an `agents.json` for the scripted harness, then from that repo:

```sh
export FLAIWHEEL_HOME=/tmp/fw-home
bun /path/to/flaiwheel/src/cli.ts tick
bun /path/to/flaiwheel/src/cli.ts status
bun /path/to/flaiwheel/src/cli.ts record gate.decided --subject is-1 --gate spec --decision approve
bun /path/to/flaiwheel/src/cli.ts read journal is-1
```

`NOTIFY.md` in the home lists what needs you.

## The parts

| Part | What it adds | Where |
|---|---|---|
| 1 | Scaffold, zod schemas for every entry kind, config and scenario; the journal (lock, append, validate on write and read) | `src/schema`, `src/journal`, `src/util` |
| 2 | Pure kernel (`fold`, `decide`, predicates, refusal text) and the `story` and `triage` policies | `src/kernel`, `src/policies` |
| 3 | Doors (workspace, check, publish, wall scan) with keyed replay; local tracker and forge | `src/doors`, `src/adapters` |
| 4 | Runtime tick (intake, reconcile, decide and execute, launch, notify), the CLI with its authority rules, scripted and claude harnesses, briefs | `src/runtime`, `src/cli.ts`, `src/adapters/harness-*` |
| 5 | Golden black-box scenarios played only through the CLI | `test/golden` |

Tests: `test/unit` (pure), `test/integration` (real git in temp dirs), `test/golden` (black box).

## Golden scenarios

Each scenario is a folder in `test/golden/scenarios/<name>/`:

- `scenario.json`: a description, the issues to create, extra repo files, config overrides, and the steps: `{ "tick": n }`, `{ "owner": [...] }` (optionally with `expectExit`), `{ "merge": 1 }` (the world merges PR 1), and a tick with `fault` (`FLAIWHEEL_FAULT`) for crash tests.
- `agents.json`: the scripted agents, one script per run of each role, in order.
- `journal.<subject>.jsonl` and `transcript.txt`: the expected output.

The runner builds a fresh temp repo with a bare remote and a tiny project whose `tests` check is `sh test.sh`, then plays every step as a `bun src/cli.ts` subprocess. `test/golden/assertions.ts` also checks a few facts directly for each scenario, such as exactly one PR, NOTIFY.md naming the ready gate, refusals exiting 3, or the labels applied.

| Scenario | Shows |
|---|---|
| `story-happy` | issue to merged PR with spec and ready approvals |
| `story-early-publish-refused` | publish before check and review: refused, exit 3, every missing predicate and what to do instead |
| `story-review-rework` | blocking finding, rework run, finding resolved, second review, PR |
| `story-rework-limit-escalation` | rework limit reached: escalation gate, owner rejects, closed `abandoned` |
| `story-crash-recovery` | agent exits without `end` (`run.crashed`, retry); tick killed after the publish push, replayed: one PR |
| `story-wall-refused` | forbidden term in the diff: wall refusal naming term and file, rework, clean PR |
| `story-agent-cannot-forge` | agent records owner and runtime kinds: exit 3, nothing written; owner refusals too |
| `story-time-stop` | agent sleeps past `runSeconds` (2 s): killed, `run.stopped time`, escalation approved, new run finishes |
| `triage-batch` | two unlabelled issues triaged, labelled `triage:<outcome>` with one comment, closed |

### How to read a golden file

- **transcript.txt** is what a person at the terminal would see. `$ flaiwheel …` is a command the test ran as the owner. Its output follows. A tick prints one line per journal entry it appended: `<subject>:<seq> <author> <kind> <summary>`. Lines starting with `  | ` are the scripted agent's own session inside that tick: its commands (`$ flaiwheel record …`), their replies, and `[agent <run> exited N]`. `[exit N]` follows any command that did not exit 0 (3 = refused, 137 = fault injected).
- **journal.&lt;subject&gt;.jsonl** is the subject's journal, one entry per line, with `at` removed. `cause` points at the seq an entry answers, for example a `refused` pointing at its `want.publish`.
- **Placeholders.** `<h1>`, `<h2>`, … stand for git hashes and the spec's sha256, numbered by first appearance across the scenario's files. The same tree is the same `<hN>` in the journal and the transcript, and a 7-character short hash gets its full hash's number. `<tmp>` is the scenario's temp directory.
- A golden file is accepted only after someone has read it against SPEC.md. When behaviour changes on purpose, run `UPDATE_GOLDEN=1`, read the diff, and fix the code (not the golden file) if the diff shows wrong behaviour.

### Walkthrough: story-happy

1. Tick 1: intake sees issue 1 (labelled `flaiwheel`, assigned to `you`) and starts story `is-1` (`event.received`, `subject.started`).
2. No spec yet, so the policy plans a `planner`. The workspace door opens the story worktree and the run starts.
3. The planner writes the spec and records `want.seal`. The runtime answers with `gate.waiting spec <h1>`, where `<h1>` is the spec's hash.
4. Tick 2 prints `nothing to do`: the story is waiting for the owner.
5. The owner records `gate.decided spec approve`. Tick 3 plans an `implementer`, whose brief shows ✓/✗ for each publish predicate.
6. The implementer commits `ok.txt` and records `want.check`. The check door runs `sh test.sh` at tree `<h3>` and records `check.result passed`.
7. The implementer ends `ok`, so the policy plans a `reviewer` at `<h3>`. Tick 4 opens a read-only snapshot and the reviewer ends `ok`.
8. All `publish.pr` predicates now hold at `<h3>`. The publish door pushes `story/is-1` and opens PR #1, then the runtime asks for the `ready` gate (`gate.waiting ready` and a `notify`), which `status` shows.
9. The owner approves `ready`, and the next tick marks PR #1 ready (`publish.ready`).
10. The world merges PR 1. The next tick records `event.received pr:1:merged` and `subject.closed merged`, and the final tick prints `nothing to do`.
