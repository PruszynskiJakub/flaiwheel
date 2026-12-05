# Prototype notes

Decisions taken where SPEC.md leaves room. One bullet each.

## Part 1: scaffold, schemas, journal

- Journal append is synchronous (`Bun.sleepSync` between lock retries): simplest correct use of `O_EXCL`; the lock is held only for read-head + one write + fsync.
- Lock retry means 1 attempt + 50 retries, 20 ms apart (about 1 s), then `JournalLocked`. A lock file left behind is never removed automatically.
- The head check re-reads and validates the whole journal under the lock, so append also refuses to extend a corrupt journal (`JournalCorrupt`).
- Validation on write failing throws `JournalInvalid` and writes nothing; author rules are enforced by the schema layer as author classes (`runtime|world|owner|agent`). The reviewer-only rule for `finding.raised` needs the run's role and is enforced at the entry point (`ReviewerOnlyKinds`).
- All `data` schemas and the envelope are strict: unknown keys are invalid.
- On read, a journal must end with a newline; a truncated last line is corrupt. seq must equal the line number, id must be `<subject>:<seq>`, and subject must match the file.
- `end` with `status: stuck` requires a non-blank `note` (checked in `validateEntry`).
- Tree fields are 40-hex (or 64-hex for sha256 repos) git hashes; `run.started.tree` is nullable (planner/triager runs have no tree). `want.seal.hash` is a 64-hex sha256 of spec.md.
- `subject.started.issue` is the numeric local issue number; `event.received.ref` is a string.
- `door.requested.params` is an object; `door.finished.result` is any JSON value.
- Config: `base` defaults to `main`, `remote` to `origin`, `wall` to `{ forbid: [] }`, `limits` to `{}` (policy defaults apply). `harness: { kind: "claude" }` may carry an optional `model`.
- Local tracker issue shape (`IssueSchema`): `{ number, title, body, state, labels, assignee, comments }` with defaults.
- Golden `scenario.json`: `{ description?, issues, files, config, steps }`; `files` are written into the fresh target repo, `config` is a shallow override of the runner's default `flaiwheel.json` and the merged result is validated with `ConfigSchema`.
- Home paths are centralised in `util/fs.ts` (`homePaths`), alongside `resolveHome`.
- git is spawned with a fixed author/committer identity and `GIT_CONFIG_NOSYSTEM=1` so results do not depend on the machine.

## Part 2: kernel and policies

- `Policy.matches(issue, owner)` takes config `owner` as a second argument (story needs it; triage ignores it). Story is tried before triage.
- `decide` answers pending intents (`want.check`, `want.publish`, `want.seal`) first and returns only those actions; `policy.next` runs only when no intent is pending. `want.ask` and `want.outcome` are state, not intents.
- `want.publish` also requires `pr.absent` (refused once a PR exists). A missing door/gate in the policy is refused with `missing: ["policy <name> has no <door.op> door"]`.
- `refused.doInstead` holds the help commands (one per missing predicate, deduped); the trailing `or end the run: …` line is added by `refusalText` only.
- Story rule 11 (merged → close) is checked right after rule 1, so a merge always closes.
- Story rule 5 uses "no review done at T" (a reviewer at T that ended without `ok` gets planned again) instead of "no reviewer started at T"; crashed reviewers go through the crash rule first.
- A failing `tests` check at T, or a failed `publish.pr` at T, sends the implementer back as rework (subject to the rework limit, then escalation). The publish attempt is identified by `params.tree`.
- Runs that end `quiet`, or `waiting` without `want.ask`, never escalate on their own: rules 2-5 plan the role again (SPEC §6 lists the only escalation triggers: stuck, run.stopped, rework limit, 2 crashes in a row).
- Escalation approved: if the last run did not end `ok` (stuck, stopped, crashed) its role is planned again; otherwise (rework limit, failed check/publish) the normal rules continue with the rework count reset. Crash streaks count only runs planned after the last escalation approval.
- Every escalation is `gate_wait escalation` + a `notify` with the reason (gate.waiting has no reason field).
- A rejected `ready` gate leaves the story waiting (no rule applies).
- Rework count = `run.planned` with `rework: true` since the last escalation approval. `run.cost` entries are summed per run as information only; no decision reads them.
- Keys not given by the spec: `ready:<subject>` for publish.ready. Policy-made `publish.pr` uses the latest `want.publish` title/body for T, else the issue title and `Closes #<n>`. Label comment: `Triage outcome: <outcome>.`
- Triage default limits: rework 0, runSeconds 1800. Story: rework 2, runSeconds 3600. There is no token budget (docs/wiki/decisions/limits-rework-and-time-only.md).
- Reviews are runs with role `reviewer`, at their `run.started` tree.

## Part 3: doors and local adapters

- Local tracker issues are `<tracker.dir>/<n>.md` (in the target repo): frontmatter `id/title/labels/assignee/state` (YAML subset: numbers, bare words, JSON strings, flow lists), body, then a `## Comments` section with one `### comment <k>` heading per comment. `id` maps to `IssueSchema.number`.
- Forge PRs are validated by `PrSchema` (`src/schema/forge.ts`); a PR number is claimed with `O_EXCL` on `forge/prs/<n>.json`.
- Doors are called as `runDoor(ctx, {door, op, key, params, cause?})` (`src/doors/index.ts`); reconcile uses `replayUnfinished(ctx)`. Door receipts are appended at the current head (retried on `JournalConflict`), since they do not depend on what was read.
- Every effect is idempotent for its key (open/snapshot reuse a matching worktree, pr reuses the PR with that key, ready/label do only the missing part), so a fresh request for a key already done is safe. Only replay reports `replayed: true`, when its lookup finds the effect done.
- A door refusal (check `clean tree` / `tree`, publish `wall`) writes `door.requested`, then `refused` (cause = the door's cause, or the `door.requested` seq when there is none; intent = the cause entry's kind, else `<door>.<op>`), then `door.finished { ok: false, result: { refused: { rule, missing }, … } }`.
- A door op that throws (git failure, rejected non-force push, unknown PR) finishes `ok: false` with `result: { error }`; no refusal entry.
- The fault exit fires only when the op actually changed something (`effect: true`); for check.run the effect includes writing `check.result`.
- check.run: directory is `params.dir`, else the story worktree. Dirty = any `git status --porcelain -z --untracked-files=all` record (read untrimmed; a rename names its new path). If `params.tree` is given and differs from the clean `HEAD^{tree}`, the door refuses with rule `tree`. `door.finished.ok` equals `passed`. The log path (`logs/<run>-<check>-<n>.log`, run = `params.run` or the context's run or the subject, n = next free) is what `check.result.log` holds. Over 64 KB the log keeps its tail behind a `[log truncated: …]` line. A timeout appends `[check timed out after Ns]` and fails.
- publish.pr fetches `<remote>/<base>` and scans the diff `refs/remotes/<remote>/<base>...story/<subject>`: each changed file's path (from `git diff --name-only -z --diff-filter=d`, so binaries, renames and mode-only changes count) plus its added lines inside `@@` hunks (removed lines are not scanned), plus `PR title` and `PR body`. Each (term, file) is reported once as `wall: "<term>" in <file>`.
- workspace.snapshot takes `params.run` and either `commit` or `tree`; a tree is resolved to the newest commit on `story/<subject>` with that tree. Snapshots are not chmod'ed read-only; read-only is a role property (§6).

## Part 4: runtime, CLI and harnesses

- Extra files beyond SPEC §2: `runtime/context.ts` (config, `Runtime`, `CliError`), `runtime/describe.ts` (one line per entry), `runtime/agent.ts` and `runtime/owner.ts` (command handlers behind `cli.ts`), `adapters/harness.ts` (the `Harness`/`RunSpec` interface).
- Intake is level-triggered: an issue or merged PR whose event id is already in its subject's journal is skipped, so a second tick with nothing new appends nothing. `event.duplicate` is written by `deliver()` when an event is delivered again (e.g. a concurrent tick), once per event id; later repeats are ignored.
- A tick prints one line per journal entry it appended (`<id> <author> <kind> <summary>`), with the scripted agent's transcript in between as `  | …` lines; with nothing appended it prints `nothing to do`. NOTIFY.md is rewritten only when its content changes and is not reported as a line.
- Agents get `FLAIWHEEL_HOME`, `FLAIWHEEL_RUN`, `FLAIWHEEL_SUBJECT`, `FLAIWHEEL_REPO` (the target repo, for config and quick intents) and `FLAIWHEEL_BRIEF`. The subject falls back to the run id without `-r<k>`.
- Run working dirs: planner and implementer run in the story worktree, the reviewer in `snapshots/<run>` (snapshot door at the last implementer end tree), a triager in `subjects/<subject>/`. `run.started.tree` is the worktree tree for implementers, the snapshot tree for reviewers, null otherwise. Workspace and snapshot are opened through their doors (`ws:<subject>`, `snap:<run>`), skipped when the key already finished ok and the path exists.
- Agent commands stamp trees from `git rev-parse HEAD^{tree}` of the cwd: required for `want.check`, `want.publish`, `finding.raised`; on `end` only when the cwd is a git checkout. `end --handoff <path>` copies the file to `subjects/<s>/handoffs/<run>.md` and stores that path.
- Quick intents (`want.check`, `want.publish`) append the intent, then run the subject's decide/execute loop in the CLI process and print the result: a refusal (text from `refusalText`, exit 3), `check <name> passed|failed at <t7> (log: …)` (exit 0 either way), `PR #n opened: <title>`, or a door error (exit 1).
- Owner `gate.decided` is refused (exit 3) unless that gate is waiting; owner records on a closed subject are refused. Owner kinds recorded with `FLAIWHEEL_RUN` set, and agent kinds without it, get `refused: <kind> is not an agent|owner kind` (exit 3). `tick` and `watch` with `FLAIWHEEL_RUN` set are refused (exit 3).
- Refusals (exit 3) print to stdout, other errors to stderr as `flaiwheel: …`. With `--json` every outcome, errors included, is one JSON value on stdout (`{ ok: false, code, error }` for errors). Agent replies, refusals included, end with the news line when the run is known.
- News = entries after the run's cursor not written by the run itself; every agent reply moves the cursor to the head. The cursor starts at the `run.started` seq.
- Scripted agents: scripts are a queue per role across the whole home: the k-th run of a role ever started (any subject, crashed runs included) plays script k. A `sleep` step prints `sleep <ms> ms` and waits. The adapter kills the child (SIGKILL) at `runSeconds`, adds `killed at the run time limit (<ms> ms)` to the transcript and reports `timedOut`; the launcher then records `run.stopped time` itself, since the synchronous run blocks the tick and the reconciler never sees it live.
- Liveness: the scripted harness tracks its running children in memory (it is synchronous); the claude harness checks `runs/<run>/pid`. Reconcile checks time, then liveness, so a stopped run is never also marked crashed.
- The claude harness writes the `flaiwheel` shim to `runs/<run>/bin/flaiwheel` and claude's output to `runs/<run>/output.json`; `--model` is passed when config sets one.
- Brief: publish predicates are judged at the run's start tree, else the last implementer end tree. Over 8 KB the latest handoff is cut first, then the issue body, each with a `[… truncated: N characters dropped …]` note; a hard byte cut is the last resort.
- A launch that throws (e.g. a workspace door failure) prints `<subject>: launch failed: …` and leaves the run planned; the other subjects still launch.

## Part 5: golden black-box scenarios

- Golden runner files: `test/golden/golden.test.ts` (the test), `runner.ts` (sandbox, steps, transcript), `normalize.ts`, `assertions.ts` (direct facts per scenario). Setup (repo files, issues, agents.json) is written by the runner; every step after that is a `bun src/cli.ts` subprocess, except `merge`, which marks the forge PR merged (the world).
- The tiny project is `test.sh` (`grep -qx ok ok.txt`) with `checks.tests: "sh test.sh"`; scenario `files` add to or replace it and are committed and pushed to `main` before the first tick.
- `{ "tick": n }` runs n ticks. A tick step may carry `fault` (passed as `FLAIWHEEL_FAULT`) and `expectExit` (default 0); this extends `ScenarioStepSchema` because the crash scenario needs a tick that dies after the publish push. Every step's exit code is checked against `expectExit` (default 0).
- Transcript: `$ <command>`, its stdout, stderr lines as `stderr: …`, then `[exit N]` when N≠0; a blank line between commands; merge shows as `$ world: merge PR <n>`.
- Normalization uses one hash map per scenario, shared by its journals (sorted by subject) and the transcript, so a tree has the same `<hN>` everywhere. 64-hex (spec sha256) counts as a hash too. A 7-hex word is replaced only when it is the prefix of a 40/64-hex hash seen in the scenario (so numbers like `3000000` stay). Temp paths: the scenario's temp root and its realpath.
- A tick killed by a fault prints nothing (tick output is printed at the end), so `story-crash-recovery` runs `read journal` after the killed tick to show what it recorded.
- Brief: the Role section also says `why this run: <run.planned reason>` and lists `refused` entries recorded since the last run of the same role ended, so a rework run after a wall refusal knows what to fix. The spec line is shown only for story subjects.

## Review fixes

- Story rule 7's check runs with `params.fresh: true`: the Check door makes a throwaway detached checkout of the commit with tree T at `snapshots/<subject>-check-<t7>`, runs there, and removes it, so nothing an agent left in its worktree (a handoff file, scratch files) can block or change the result. Agent `want.check` still runs in the story worktree and is refused there when it is dirty.
- Only a `check.result` with `passed: false` at T counts as a failed test (rework). A check door at T that finished without a result (an agent's refused `want.check`, an error) does not: the policy runs its own fresh check. If the policy's own check finishes without a result, it escalates once (`check tests could not run at T: …`); an escalation approval after that attempt runs it again. Extra golden: `story-dirty-worktree-check`.
