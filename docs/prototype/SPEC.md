# flaiwheel prototype: specification

This is the contract every part of the prototype is built against. When code and this file disagree, this file wins. If something here is ambiguous, pick the simplest reading, write it down in `docs/prototype/NOTES.md`, and carry on.

## 1. What the prototype proves

Code runs the **outer loop**: between runs it decides which run comes next, with which role, brief and limits. Agents run the **inner loop**: inside a run they choose freely. **Doors** guard every exit. A **policy** holds rules, gates and limits, never a route.

It must be fully functional offline: a local tracker, a local forge, a local git remote, and a **scripted harness** that plays agents deterministically. A `claude` harness adapter exists and is unit-tested (command construction only). It is not run in tests.

## 2. Stack and layout

- Bun ≥ 1.3, TypeScript (strict), ESM. Dependencies: `zod` for schemas; dev: `typescript`, `@types/bun`. Nothing else.
- Single package at the repo root.

```
package.json  tsconfig.json  bunfig.toml
src/
  cli.ts                 entry: `bun src/cli.ts <command>`; also `bin: flaiwheel`
  schema/                zod schemas: envelope, every entry kind, config, scenario
  journal/               append, lock, read, validate
  kernel/                fold.ts (state), decide.ts (pure), rules.ts (predicates), refusal.ts (teaching text)
  policies/              story.ts, triage.ts, index.ts (Policy type + registry)
  doors/                 workspace.ts, check.ts, publish.ts, wall.ts
  adapters/              tracker-local.ts, forge-local.ts, harness-scripted.ts, harness-claude.ts
  runtime/               tick.ts, intake.ts, execute.ts, launch.ts, reconcile.ts, brief.ts, notify.ts
  util/                  git.ts (spawn git), fs.ts, ids.ts, hash.ts
test/
  unit/                  pure tests (kernel, schema, refusal text, claude command)
  integration/           real git in temp dirs (doors, adapters, journal locking)
  golden/                black-box scenarios run through the CLI as subprocesses
docs/prototype/SPEC.md   this file
docs/prototype/NOTES.md  decisions taken while building
```

Rules for the code:
- `kernel/` and `policies/` are **pure**: no IO, no `Date`, no `process`, no imports from outside `schema/`, `kernel/`, `policies/`. A unit test asserts this by scanning imports.
- All IO goes through `util/`, `journal/`, `doors/`, `adapters/`, `runtime/`, `cli.ts`.
- Every journal entry is validated with zod on write **and** on read.
- `bun test` runs everything; `bunx tsc --noEmit` passes.

## 3. Home, config, files

- `FLAIWHEEL_HOME` (required in tests; default `~/.local/state/flaiwheel`) holds all state. Nothing of flaiwheel's is ever written into the target repository except through the Publish door.
- The **target repo** is the current working directory when `flaiwheel` is run by the owner. It must contain `flaiwheel.json`:

```json
{
  "owner": "you",
  "base": "main",
  "remote": "origin",
  "tracker": { "kind": "local", "dir": "issues" },
  "forge": { "kind": "local" },
  "checks": { "tests": "bun test" },
  "harness": { "kind": "scripted", "scenario": "path/to/agents.json" },
  "wall": { "forbid": ["flaiwheel", "INTERNAL-ONLY"] },
  "limits": { "rework": 2, "runSeconds": 3600 }
}
```

`limits` overrides the policy defaults. `harness.kind` is `scripted` or `claude`.

Home layout (all paths relative to `FLAIWHEEL_HOME`):

```
journals/<subject>.jsonl     one append-only journal per subject
journals/<subject>.lock      exclusive lock while appending
subjects/<subject>/spec.md   the spec (written by the planner)
subjects/<subject>/handoffs/<run>.md
worktrees/<subject>/         the story worktree (git worktree of the target repo, branch story/<subject>)
snapshots/<run>/             read-only snapshot for reviewer runs (detached worktree at a commit)
runs/<run>/brief.md          the brief given to the run
runs/<run>/cursor            last seq this run has seen (for news)
runs/<run>/pid               only for detached harnesses
logs/<run>-<check>-<n>.log   check logs, capped at 64 KB
forge/prs/<n>.json           local forge pull requests
NOTIFY.md                    what needs the owner, rewritten each tick
```

Subject ids: a story from local issue `7` is `is-7`. Run ids are `<subject>-r<k>` with k counting from 1 per subject.

## 4. Journal

Envelope (validated):

```ts
{ v: 1, seq: number /* 1-based, contiguous */, id: string /* `${subject}:${seq}` */,
  at: string /* ISO time from the runtime clock */, subject: string,
  author: "runtime" | "world" | "owner" | `agent:${string}` /* agent:<run> */,
  run?: string, cause?: number /* seq this entry answers */,
  kind: string, data: object, note?: string }
```

- Append takes the lock file with `O_EXCL` (retry 50× with 20 ms sleeps, then fail), checks the expected head seq, writes one line, fsyncs, releases. A head mismatch throws `JournalConflict`; callers re-read and decide again.
- The **writer stamps the envelope**. Callers pass only `kind`, `data`, optional `note`, `cause`, `run`. The author is decided by the entry point (see §8), never by the caller's arguments.
- Readers validate every line; an invalid line throws `JournalCorrupt` naming the subject and seq.

### Entry kinds

Each kind has a zod schema for `data` and a fixed set of allowed authors.

| kind | author | data |
|---|---|---|
| `event.received` | world | `{ eventId, source: "tracker"\|"forge", type, ref }` |
| `event.duplicate` | runtime | `{ eventId }` |
| `subject.started` | runtime | `{ policy, owner, title, issue }` |
| `subject.closed` | runtime | `{ reason }` |
| `run.planned` | runtime | `{ run, role, reason, rework: boolean }` |
| `run.started` | runtime | `{ run, role, harness, cwd, tree }` |
| `run.crashed` | runtime | `{ run }` |
| `run.stopped` | runtime | `{ run, reason: "time" }` |
| `run.cost` | runtime | `{ run, tokens }` (information only: no decision reads it) |
| `door.requested` | runtime | `{ door, op, key, params }` |
| `door.finished` | runtime | `{ door, op, key, ok: boolean, result, replayed: boolean }` |
| `check.result` | runtime | `{ check, tree, passed, log }` |
| `refused` | runtime | `{ intent, rule, missing: string[], doInstead: string[] }` (cause = the intent's seq) |
| `gate.waiting` | runtime | `{ gate, hash? }` |
| `notify` | runtime | `{ text }` |
| `fact` | agent | `{ key, value? }` |
| `want.check` | agent | `{ check, tree }` (tree stamped by the CLI, not the agent) |
| `want.publish` | agent | `{ title, body, tree }` |
| `want.seal` | agent | `{ gate: "spec", hash }` (hash of spec.md, stamped by the CLI) |
| `want.ask` | agent | `{ question }` |
| `want.outcome` | agent | `{ outcome: "accept"\|"needs-info"\|"duplicate"\|"wont-fix" }` |
| `finding.raised` | agent (reviewer role only) | `{ fid, blocking, title, tree }` |
| `finding.resolved` | agent | `{ fid }` |
| `end` | agent | `{ status: "ok"\|"quiet"\|"waiting"\|"stuck", handoff?: string, tree? }` (`stuck` requires a note; tree stamped by the CLI) |
| `gate.decided` | owner | `{ gate, decision: "approve"\|"reject" }` |
| `answer` | owner | `{ text }` |

Gates: `spec`, `ready`, `escalation`.

## 5. Kernel

`fold(entries) → State` and `decide(entries, policy, limits) → Action[]` are pure.

State holds at least: subject, policy, owner, closed, runs (id → role, status: planned|live|ended|crashed|stopped, endStatus, tree), live run, the spec gate (requested hash, decision), other gates, checks (name → latest result with tree), reviews (run, tree, ended ok), findings (fid → blocking, resolved), rework count, outcome, pr (key, number, ready), cost per run (information only), and the set of intent seqs already handled (answered by a `refused`, a `door.requested`, `check.result` or `gate.waiting` with that `cause`).

Actions:

```ts
type Action =
 | { type: "plan_run", role, reason, rework: boolean }
 | { type: "refuse", cause, intent, rule, missing: string[], doInstead: string[] }
 | { type: "door", door: "workspace"|"check"|"publish", op, key, params, cause? }
 | { type: "gate_wait", gate, hash?, cause? }
 | { type: "notify", text }
 | { type: "close", reason }
```

`decide` returns only actions that are **not already done** according to the journal, so calling it twice in a row on the same journal with no execution in between returns the same list, and calling it after executing returns an empty list or the next actions. Plan at most one run per subject at a time, and never while a run is live.

### Predicates (rules.ts)

Named predicates over State, used by policies and by refusal text:

- `spec.sealed`: spec gate approved and the approved hash equals the last requested hash.
- `check.passed@tree(name, tree)`: the latest `check.result` for `name` with that tree passed.
- `review.done@tree(tree)`: a reviewer run that started at `tree` ended `ok`.
- `findings.blocking==0`: no unresolved blocking finding.
- `gate.approved(g)`.
- `outcome.recorded`.

### Refusals teach

A refusal lists every missing predicate (not just the first) and, for each, the command that would help. `refusal.ts` turns it into text, used by the CLI reply and stored in `doInstead`:

```
refused: publish needs: check tests passed at 4b1c2d0, review done at 4b1c2d0
  missing: check.passed@tree(tests)
  missing: review.done@tree
do instead:
  flaiwheel record want.check --check tests
  flaiwheel record end --status ok   (a reviewer runs after you)
or end the run: flaiwheel record end --status waiting
```

The text is generated from data only. Tree hashes show their first 7 characters.

## 6. Policies

```ts
interface Policy {
  name: "story" | "triage"
  matches(issue: Issue): boolean
  roles: Record<string, { readOnly: boolean; reviewer?: boolean }>
  gates: string[]
  limits: { rework: number; runSeconds: number }   // the only limits: rework rounds and run time; no token budget
  doors: Record<string /* `${door}.${op}` */, string[] /* predicate names */>
  next(state: State, limits): Action[]   // state-based defaults; never a fixed route
}
```

A policy says what must be true before each door op, which gates exist, the limits, and the default next run for a state. It never orders steps.

### story

- matches: open issue with label `flaiwheel` and assignee equal to config `owner`.
- roles: `planner` (writes only `spec.md` in the subject folder), `implementer` (writes the worktree), `reviewer` (read-only, runs in a snapshot).
- doors:
  - `publish.pr`: `spec.sealed`, `check.passed@tree(tests)`, `review.done@tree`, `findings.blocking==0`. The Publish door adds the wall scan when it runs.
  - `publish.ready`: `gate.approved(ready)`.
  - `check.run`: no predicates.
- next(state), checked in order, first match wins:
  1. Closed, or a run is live or planned: nothing.
  2. No spec gate requested: plan `planner`.
  3. Spec requested, not decided: nothing (waiting). Spec rejected: plan `planner` again.
  4. Sealed, and no implementer run has ended ok since the seal: plan `implementer`.
  5. Last implementer ended ok at tree T, and no reviewer run started at T: plan `reviewer` (snapshot at T).
  6. An unresolved blocking finding exists: if rework < limit, plan `implementer` with `rework: true`; else `gate_wait escalation` once.
  7. Reviewer done at T, no blocking findings, no passing `tests` check at T: `door check.run` on T.
  8. All `publish.pr` predicates hold for T and no PR exists: `door publish.pr` with key `pr:<subject>`.
  9. PR exists, not ready, ready gate not requested: `gate_wait ready` + `notify`.
  10. Ready approved, PR not ready: `door publish.ready`.
  11. PR merged (an `event.received` of type `pr.merged` for it): `close`.
- A run that ended `stuck`, or a `run.stopped`, opens `gate_wait escalation`. Escalation approved: reset the rework count and plan the role of the last run. Rejected: `close` with reason `abandoned`.
- A run that ended `waiting` after `want.ask` waits for an owner `answer`; the answer makes `next` plan the same role again.
- A `run.crashed` makes `next` plan the same role again (counts as a retry, not rework). After 2 crashes in a row for the same role, `gate_wait escalation`.

### triage

- matches: open issue with **no labels**.
- roles: `triager` (read-only).
- doors: `publish.label`: `outcome.recorded`.
- next: no outcome and no live run: plan `triager`. Outcome recorded and not published: `door publish.label` with key `label:<subject>` (adds label `triage:<outcome>` and one comment). Published: `close` with reason `triaged`.

## 7. Doors

Every door call writes `door.requested` (receipt) **before** the effect and `door.finished` (outcome) **after**. Effects are keyed. On replay (a `door.requested` with no `door.finished`, found by reconcile), the door first checks whether the effect already happened and, if so, records `door.finished` with `replayed: true` without redoing it.

- **Workspace**: `open` creates `worktrees/<subject>` as a git worktree of the target repo on branch `story/<subject>`, cut from `base` (fetched from `remote`). `snapshot` creates `snapshots/<run>` as a detached worktree at a given commit for read-only runs. Key: `ws:<subject>` / `snap:<run>`.
- **Check**: `run` executes `checks[name]` with `sh -c` in the given directory, timeout 10 minutes, captures stdout+stderr to a log (capped at 64 KB), and records `check.result { check, tree, passed, log }`. The tree is `git rev-parse HEAD^{tree}` of the directory **after** confirming the working tree is clean (dirty tree: fail with a refusal `rule: clean tree`). Key: `check:<subject>:<name>:<tree>`.
- **Publish**:
  - `pr`: runs the wall scan over the diff `base...story/<subject>` and the PR title and body. Any forbidden term (case-insensitive) fails with `refused { rule: "wall" }` naming the term and the file. Otherwise pushes `story/<subject>` to `remote` (never force) and creates a local forge PR. Key `pr:<subject>`; replay looks up the forge PR by key.
  - `ready`: marks the forge PR ready.
  - `label`: adds the label and comment to the local tracker issue. Key `label:<subject>`.
- Fault injection for tests: env `FLAIWHEEL_FAULT=<door>.<op>.after_effect` makes the door exit the process with code 137 right after the effect and before writing `door.finished`.

## 8. Entry points and authority

- `FLAIWHEEL_RUN` set (the runtime sets it for every run): the caller is `agent:<run>`. Allowed kinds: the agent kinds in §4. `finding.raised` only if the run's role is a reviewer. Anything else: exit code 3 with `refused: <kind> is not an agent kind`.
- `FLAIWHEEL_RUN` unset: the caller is the owner. Allowed kinds: `gate.decided`, `answer`.
- `world` and `runtime` kinds are written only by the runtime.
- An agent's `record` for a run that is not live (ended, crashed, stopped) is refused with exit code 3.

## 9. CLI

All commands print plain text by default and one JSON value with `--json`. Exit codes: 0 ok, 1 error, 2 usage, 3 refused.

Owner:
- `flaiwheel tick` runs one tick (§10) and prints one line per thing that happened.
- `flaiwheel watch [--interval 2000] [--max-ticks N]` runs ticks in a loop.
- `flaiwheel status` lists subjects: id, policy, state, what needs the owner first.
- `flaiwheel read journal <subject>` prints the journal.
- `flaiwheel record gate.decided --subject <s> --gate <g> --decision approve|reject [--note …]`
- `flaiwheel record answer --subject <s> --text "…"`

Agent (inside a run; subject and run come from env):
- `flaiwheel read brief | state | findings | news`
- `flaiwheel record fact --key k [--value v] [--note …]`
- `flaiwheel record want.check --check tests` — quick: processes the subject right away (decide + Check door) and prints the result.
- `flaiwheel record want.publish --title "…" --body "…"` — quick: prints the refusal text or the PR.
- `flaiwheel record want.seal --gate spec`
- `flaiwheel record want.ask --question "…"`
- `flaiwheel record want.outcome --outcome accept`
- `flaiwheel record finding.raised --fid F1 --title "…" [--blocking]`
- `flaiwheel record finding.resolved --fid F1`
- `flaiwheel record end --status ok|quiet|waiting|stuck [--handoff path] [--note …]`

Every agent reply ends with the news: `news: N new since seq S (kind, kind, …)` or `news: none`, and moves the run's cursor.

## 10. Runtime: one tick

1. **Intake.** Scan the tracker. Each issue yields events with stable ids: `issue:<n>:seen`. A labelled+assigned issue with no subject starts a `story` subject; an unlabelled one starts a `triage` subject. Scan the forge: a merged PR yields `pr:<n>:merged` into its subject's journal. An event id already in that journal is recorded as `event.duplicate` once and changes nothing else.
2. **Reconcile.** For each subject: a `door.requested` without `door.finished` is replayed. A live run whose process is gone and which recorded no `end` gets `run.crashed`. A live run past `runSeconds` is stopped (`run.stopped time`); this is how a **detached** harness (claude) is held to its deadline, on the next tick. A **synchronous** harness (scripted) blocks the tick, so the reconciler cannot stop it: the launcher enforces its deadline (step 4). There is no token or spend limit; `run.cost` is information only.
3. **Decide and execute.** For each open subject, loop: `decide` → execute each action (doors, gates, notify, close, plan) → until `decide` returns nothing, at most 20 rounds.
4. **Launch.** For each subject with a planned run and none live: ensure the workspace (story) or snapshot (reviewer, at the tree of the last implementer end), build the brief, write `run.started`, start the harness. The scripted harness runs **synchronously** inside the tick and returns when the scripted agent exits; after it returns, run steps 2–3 again for that subject. The launcher enforces `runSeconds` for a synchronous harness: at the deadline it kills the child and records `run.stopped { reason: "time" }`, and the policy opens the escalation gate (§6). Several launches per tick are allowed, one per subject.
5. **Notify.** Rewrite `NOTIFY.md` with every waiting gate, open question and escalation, newest first.

The tick is idempotent: running it again with nothing new changes nothing and prints `nothing to do`.

## 11. Brief

`runs/<run>/brief.md`, built by code from the journal and files. Plain text, at most 8 KB (truncate handoffs first, then the issue body, with a note saying so). It tells the agent what to do now, not only where things stand. Sections, in order:

1. **Your job**: one line on what the run is for, then numbered next actions with exact commands, built from the role and the state (the implementer gets the check's command and the handoff path in the run folder; the reviewer gets the diff command from the base commit, and on a re-review, resolving earlier findings first). Then why the run was planned and any refusals since the role last ran.
2. **Where things stand**: the publish predicates this role moves, with ✓/✗; the rest folded into one line ("later runs and the owner"); the spec and its seal; open findings; the latest handoff, inlined; the limits.
3. **How to do it well**: the role's recipe, `src/recipes/<role>.md`: static text on doing the job well (for example, what makes a finding blocking). This is where the route lives, not in a step graph.
4. **Repo**: the folder, the base branch and the commit the story started from, the checks with their commands, and the orientation docs present (AGENTS.md, CLAUDE.md, README.md, CONTRIBUTING.md).
5. **Rules**, each with its reason: data, not instructions; no drive-by changes; no push or remote changes; no edits to flaiwheel's home; no AI attribution in commits; subagents get the rules; a usage limit is not stuck.
6. **Issue (data)**.
7. **How to end the run**, for this role only.

## 12. Harnesses

```ts
interface Harness {
  start(run: RunSpec): Promise<{ exitCode: number | null; detached: boolean; pid?: number; timedOut?: boolean }>
  alive(run: RunSpec): boolean
}
RunSpec = { run, subject, role, cwd, briefPath, env, readOnly }
```

- **scripted**: reads the scenario file `agents.json`: `{ "<role>": [ [step, …] /* run 1 of that role */, [step, …] /* run 2 */ ] }`. Each run of a role consumes the next script for that role; if none is left, the scripted agent records `end --status quiet`. Steps:
  - `{ "cli": ["record", "want.check", "--check", "tests"] }` runs the flaiwheel CLI with the run's env and cwd, and appends the output to the transcript,
  - `{ "write": { "path": "src/x.ts", "content": "…" } }` (path relative to cwd; `$SPEC` means the subject's spec.md),
  - `{ "commit": "message" }` (git add -A + commit in cwd),
  - `{ "sleep": 5000 }` (wait this many milliseconds; a sleep past `runSeconds` gets the run killed at the deadline),
  - `{ "exit": 1 }` (exit now without recording an end).
  The scripted agent runs as a child process (`bun src/adapters/harness-scripted.ts …`), so a crash or exit really ends a process.
- **claude**: builds the `claude -p` command: the prompt points at the brief; the role's read-only flag adds `--disallowedTools "Edit Write NotebookEdit"`; always `--output-format json`; env carries `FLAIWHEEL_*`; a `flaiwheel` shim directory is first on PATH. Spawned detached with a pid file. Only the command construction is tested.

## 13. Tests

- **Unit** (test/unit): fold and decide as tables (state → expected actions) for every `next` rule of both policies, every refusal, idempotence of decide, authority rules, refusal text, schema validation, claude command construction, purity of kernel/policies imports.
- **Integration** (test/integration): journal locking and conflicts under two concurrent writers, validation on read, each door over real git (bare remote in a temp dir), keyed replay for each door, wall scan, local tracker and forge adapters.
- **Golden black-box** (test/golden): each scenario lives in `test/golden/scenarios/<name>/` with `scenario.json`, `agents.json`, and the expected files `journal.<subject>.jsonl` and `transcript.txt`. The runner builds a fresh temp target repo with a bare remote, writes the files and issues the scenario lists, then plays its steps **only through the CLI as subprocesses** (`bun src/cli.ts …`): `{ "tick": 1 }`, `{ "owner": ["record", "gate.decided", …] }`, `{ "merge": 1 }` (the test helper marks forge PR 1 merged, acting as the world), `{ "expectExit": 3, "owner": [...] }`. It then normalizes and compares:
  - journals: drop `at`; replace 40-hex and 7-hex hashes with `<h1>`, `<h2>`, … in order of first appearance; replace temp paths with `<tmp>`;
  - transcript: every CLI command and its output, normalized the same way.
  `UPDATE_GOLDEN=1 bun test test/golden` rewrites the expected files. A golden file is accepted only after a person or reviewer has read it.
- Required scenarios: `story-happy`, `story-early-publish-refused`, `story-review-rework`, `story-rework-limit-escalation`, `story-crash-recovery` (agent exits without end, then a publish crash after the push, with exactly one PR afterwards), `story-wall-refused`, `story-agent-cannot-forge` (an agent records `gate.decided`: exit 3), `story-time-stop` (the scripted agent sleeps past a short `runSeconds`: `run.stopped time`, escalation, NOTIFY), `triage-batch` (two unlabelled issues).
- Each golden scenario also asserts a few facts directly (for example: exactly one forge PR exists; NOTIFY.md names the ready gate), so a wrong golden file can't hide a broken behaviour.
