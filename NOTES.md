# Notes

Readings taken where docs/SPEC.md leaves room, open questions, and where main's code is behind the SPEC. One bullet each. Settled owner rulings live in ADRs under [docs/wiki/decisions/](docs/wiki/decisions/); a new ruling goes here first, then into an ADR.

## Code behind SPEC

SPEC is the target and is ahead of main. What main does differently, until the rebuild:

- **Capabilities.** `by: writer|builder|judge|decider[/<skill>]`, one module each in `src/vocab/capabilities/` (evidence rule, text views, tool policy, runner); `run.planned`/`run.started` carry `capability`; `rework:` names a capability. SPEC: `by:` names an executor, a goal delivers `commits: true`, `findings: true` and/or `files: [list]`, `rework:` names a goal.
- **crew.yaml.** `staff` per capability, `apart`, inline `{ harness, model, runner }` lines, a per-machine override `~/.config/flaiwheel/crew.yaml`; no fallback. SPEC: `executors:` in `repo.yaml`, fallback lists, no `apart`, no override.
- **Agent commands write findings.** `flaiwheel finding`, `resolve` and `outcome`; `END_CHECKS` for `writer/slice` and `writer/pr`. SPEC: delivered files in `$FLAIWHEEL_OUT`, checked at `end ok`, `findings.json` turned into the same journal entries.
- **Runners per capability.** The builder in the issue's worktree; judge and writer in a `git clone --shared` of the branch head or the base; the decider in a per-issue folder with no checkout. SPEC: `commits: true` in the worktree, every other agent goal in a throwaway copy (at the base before a branch exists).
- **Tool policy per capability.** Builder in bypass; the others `--restricted --strict-mcp-config` with allow lists, so they don't load the repo's `CLAUDE.md` or skills; the claude runner drops credentials from the run env. SPEC: one tool policy for every run, the user's environment and harness configuration as is, plus the door denies.
- **Skills.** A default skill per capability, `with: { skills, do }`, `.flaiwheel/skills/` overrides, an unknown-skill refusal, skill hashes in `run.started`, a per-run plugin. SPEC: `skills:` and `do:` are optional goal keys, skills are hints the harness loads natively, flaiwheel's methods ship as one plugin.
- **Names.** Main's code says `subject` (`subject.started`, `subject.closed`, the envelope's `subject`, `FLAIWHEEL_SUBJECT`), `producer`, `product` (`evidence.product`), `sensor` (`observed.sensor`), `class` on evidence, readers, and `run:` for a check goal. SPEC: `issue`, the five keywords, `version` (`evidence.version`), `observed.name`, no `class`, `check:`.
- **Delivered files.** `files:` as a map `{ <file>: <reader> }`, `with:` for reader params. SPEC: `findings: true` beside `commits: true`, `files:` a plain list of any files, `with:` refused on a `by:` goal.
- **Overlays.** `team.yaml` overlays and their merge rules; a home policy with a built-in's name is refused (`duplicate`); `starts` is never inherited. SPEC: no overlays; a home policy with a built-in's name replaces it and may extend it; a child without `starts` keeps the parent's.
- **Handoff and news.** `flaiwheel handoff`, `runs/<run>/handoff.md`, `run.ended.handoff`; a `news:` line on every agent reply, `flaiwheel news`, a cursor per run. SPEC: none of them.
- **Forbidden words.** `open-pr` takes `with: { wall }`, failing `wall: "<term>" in <file>`. SPEC: `with: { forbid }`, failing `forbidden word "<term>" in <file>`.
- **Triage.** `outcome` by the decider (`outcome.recorded`, `with: { outcomes }`), then the `label` door. SPEC: `answer` by `writer` delivers `comment.md`, the `comment` door posts it as one issue comment.
- **State.** `FLAIWHEEL_HOME` (the folder of journals and runs). SPEC: state per home at `~/.local/state/flaiwheel/<home-id>/`, `FLAIWHEEL_STATE`.
- **No `init`.** SPEC §11 has one.
- **Fan-out** (`epic`, `slice`) is built in on main; it is not in v1 ([fanout.md](docs/wiki/explorations/fanout.md), rulings F2–F6).
- **Tests in the old model.** `test/golden/scenarios/*` (each `agents.json` keyed by capability ref, each `transcript.txt` with capability run lines and `flaiwheel finding|resolve|outcome` calls) and `test/unit/loader.test.ts`'s GOLDENS 15 `explain` assertion (skipped) reflect main, not GOLDENS.md; they are rewritten with the build. Scenarios 04, 06, 08, 15 and 16 move from `team.yaml` to `.flaiwheel/policies/story.yaml`; 06 becomes `story-forbidden-word`, 15 `home-policy-migrations`. The same file's `triage` explain test (`door label`, `on outcome`) reads main's built-in and changes with it.

Reusable parts are on branch `experiment/capability-axes` (worktree `../flaiwheel-capability-axes`): executors and fallback lists, state per home, copies at the base. Its nested-repo checks, read-only copies and `derivedWall` wait for stories that use other repos (not in v1).

## Readings

The readings the spec took are listed at the end of [SPEC.md](docs/SPEC.md) and of [GOLDENS.md](docs/GOLDENS.md), not repeated here. The bullets below are the build's; where one disagrees with SPEC, SPEC wins.

### Files and journal

- `repo.yaml`: only `owner` is required; `base` defaults to `main`, `remote` to `origin`, `tracker` to `{ kind: local, dir: issues }`, `forge` to `{ kind: local }`, `checks` to `{}` (the goldens' repo.yaml has only `owner` and `checks`).
- A goal in a policy file names exactly one of the five keywords (it replaces a parent's goal whole). A schema error; the loader still refuses a flattened goal with none.
- `approve:` accepts only `owner` in v1 (named approvers are out of v1).
- Door, observe and check names are checked by the schema only as kebab names; the loader checks them against the registry and `checks`.
- `starts:` is a map with exactly one entry (`issue`); its params are checked by that module, not the file schema.
- `on:` accepts one name or a list; `needs:` only a list. `if:` is a string or a non-empty list of strings (AND); its atoms are parsed by the loader.
- Durations are `<n>s|m|h|d` with n ≥ 1 and no leading zero.
- The pinned flat graph (`issue.started.graph`, `policy.migrated.graph`) is `{ policy, starts?, if? (list), sources, goals (graph order; each with its keyword and name, on, needs, rework?, if? (list), with?, source), done, limits (ms) }`. It carries the policy's `starts` and policy-level `if` so the pin is the whole flattened policy (§4.2), though the policy `if` only matters at start.
- Limits have no defaults: each of `rework`, `time`, `wait` may be absent after flattening, and an absent limit is not enforced.
- `cause` on the envelope is the seq of an earlier entry of the same journal.
- `run.started.model` is nullable (a scripted run has no model). `evidence.version` is a map of ids (`{ diff, tree }`, `{ text }`; empty for a check, whose version is the entry itself).
- `decided reject` needs a note, like `run.ended stuck`.
- Cross-field rules in `validateEntry`: id is `<issue>:<seq>`; an agent author's run, the envelope `run` and any `data.run` belong to the issue; the envelope `run` equals an agent author's run; door keys start `<issue>/<goal>/`; evidence from an agent names its run; an `escalation` wait is for the owner.
- A journal whose last line has no newline is corrupt (a torn write) at that line's seq; nothing is repaired automatically.
- Diff id of an empty diff is `null`. The diff is taken with fixed options (`--no-color --no-ext-diff --no-renames`, `a/`/`b/` prefixes, `--full-index --binary`, `--unified=0`) so user git config can't change it. Git runs with `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL=/dev/null`, so no user config (signing, hooks, merge settings) changes a run.
- State paths refuse an issue that is not an issue id and a run that is not `<issue>-r<k>` before building a path. The journal's directory is fsynced when the journal file is first created.
- Purity: every `.ts` under `src/kernel`, `src/loader` and `src/vocab` is pure unless its name ends in `.io.ts`. The test follows relative imports transitively, allows only the `zod` package, and allows `Bun.YAML` but no other `Bun.`, `process`, `globalThis`, `performance`, `crypto`, timers, `console`, `import.meta`, clock or randomness.
- **Test tiers.** `test/unit` and `test/integration` run before every commit (`bun run test:local`); `test/e2e` (drives the CLI or a whole tick through `helpers/cli-world.ts`) and `test/golden` before a merge to main (`bun run test:e2e`). §15's brief snapshots are in `test/e2e/brief.test.ts` because they are built through the CLI.

### Loader

- Extends: `starts`, `done` and the policy `if` are inherited when the child doesn't write them. `without` needs `extends`; a `without` name the parent lacks is refused; references to a removed goal (in `on`, `needs`, `done`) are dropped with it.
- Which version a goal is recorded at (SPEC §5): a check at the code's tree; `approve` at the code's diff and a text's hash; `update-branch` at the tree, and only it may be `on: base`; `mark-ready` at each goal's version; `comment` at the text's hash; `open-pr` and observe goals read nothing through `on:`.
- Dangling: a goal outside the closure of the `done` goals over `on` and `needs`.
- Precedence is checked at load: two starting policies whose `issue` params could match one issue (not unlabelled-vs-labels, not two different literal assignees; `owner` may be anyone) with the same specificity (the number of labels) refuse the load.
- `if:` atoms take comma-separated arguments without nested parentheses; `labels(a, b)` needs all of them; `only-paths` is false with no changed paths; `size` is the number of changed lines; an unknown condition input makes an atom unknown (three-valued; `explain` shows `?`).
- Observe values: `pr-merged` is `open | merged | closed` (closed fails); `pr-comments-resolved` is `{ open: [comment ids] }`. Their `observed` names are `pr-merged` and `pr-comments`, as in the goldens.
- The flat graph gains `extends` (ancestors, nearest first, for the `extends` condition) and, on `approve` goals, `peopleLast`: the agent and check goals whose `on` shares a target (not `base`) with the approval, in graph order.
- `explain`: columns at the goldens' widths; a cell that runs into the next column pushes it two spaces on; on/needs wraps at its column width. The notes column shows `rework <goal>`, `people last: after …`, and `wait <limit>` for an observe goal without `rework`, after an `off (…)` or `if … ?` marker (separated by `; `). Needs on off goals are hidden. Limits print as written (`60m`).
- `policy check` and `policy match` have no golden; their formats are ours (`src/loader/report.ts`, `src/loader/match.ts`).
- Built-in policy files live in `src/policies/builtin/`; `src/config/read.ts` is the only IO around the loader.

### Deciding (`src/kernel/`)

- What it reads of the world: `issue` (`{ labels, assignee }`), `base` (key the base name, value its sha), `branch` (key the branch, value `{ diff | null, tree, head, paths?, size? }`). Goal `if:` condition inputs come from them. A goal `if` that is unknown (no paths yet) is not off. The policy `if` is evaluated on the `observed` entries before `issue.started`.
- Version keys: an evidence's `versions` are keyed by its `on:` goal (`code`, `spec`, …), `base`, and a door's own `tree` (update-branch) or `head` (open-pr). So a check's versions are `{ code: <tree> }`.
- Versions: the code's is the latest observed branch value (diff and tree), whoever moved it; a text's is the latest ok evidence's `version.text`; a check's and a findings goal's decision is its evidence entry id; an approval's is the `decided` id; a door's is the version its module names as its receipt (open-pr `head`, update-branch `base`), else its `door.finished` id; an observe goal's is its value (a string as is, else JSON). No file in `src/kernel/` names a door.
- A door that moves the branch (`update-branch`) records `door.finished.versions` after the effect (the new tree). The `cross_door` action carries the versions before the effect; the runtime replaces the tree-based ones. Every door records its own version, so a replay after a crash still closes.
- A goal's evidence is the latest entry whose versions match the current ones (not only the very latest entry), so a revert brings older evidence back.
- Off counts as holding for `needs:` and for people last; a goal `on:` an off goal stays blocked (no version to read). The loader warns (`on-conditional`) when a goal is `on:` a goal whose `if:` it doesn't also carry.
- State precedence: off, blocked (incl. versions that have no id yet), producing (a run planned or live for the goal, a question unanswered, a door requested and not finished, an open wait at the current versions), then holds / failed / due from the evidence.
- **Done on own evidence.** A `done` goal that is not off closes the issue when its own evidence holds at its current versions, even while derived blocked (merging a PR moves the base, which makes `up-to-date` stale).
- Failure texts: `evidence.detail.summary`, else a findings goal's `detail.open` (`F1 open`), else `<goal> failed`; `door.finished.result.error`, else `result.summary`; a rejection's note; for observe goals the module's `describe(key, value)`.
- One rework per failure: a failure is handled once a run planned after it has ended (`run.ended` or `run.stopped`; a crash is retried, not an end). Then the goal is due again; an observe goal writes `waiting { who: world, versions: { <name>: <value> } }` and stays producing until a new value. A new value that still fails is a new failure.
- A failure without `rework:` is failed until its escalation is approved: once an `escalated` whose `cause` is that failure's seq is followed by an approving `decided escalation`, the goal is due again, so a door retries under the next key. An escalation about something else doesn't handle it. Likewise a run trigger (stuck, stopped, waiting, crash) is handled by an `escalated` with its end's seq as `cause`.
- Approving a rework-limit escalation lets that failure's rework go ahead even if the count still reaches the limit. `escalate` actions carry `cause`; the runtime writes it on `escalated`.
- Crash retries are planned with `rework: false`, the same goal, `cause` = the crash's seq. Crashes in a row are counted per goal since the last approved escalation.
- A run that ends `waiting` without a `question.asked` escalates. A question has no `waiting` entry, so no wait limit; the answer plans the goal again (`cause` = the `answered` seq), once no run is planned or live.
- **Each `answered` answers one question: the newest still open when it was written.** `flaiwheel answer` names that question in its reply; an older one stays open, is listed in waiting.md and gets the next answer. See Spec questions.
- An observe goal with no observed value yet is `due` (`not observed yet`) but gets no `wait`. The runtime observes every observe goal that is neither off nor blocked before stepping, so a value exists by the next step.
- The `escalate` action is executed as both entries, `escalated` then `waiting { goal: escalation, who: owner }`. The separate `ask escalation` action only repairs a crash between the two writes.
- Wait limits apply to owner and world waits on goals while the goal is producing, not to the escalation's own wait. Stuck, stopped, crash and wait-limit triggers escalate once.
- `record_evidence`: versions are the run's `run.started.versions` (what it saw), else the current ones. A `files:` goal's hash comes from `run.ended.files`. A run that commits with no branch value or an empty diff gets failed evidence `nothing committed`. A findings goal is ok iff no blocking finding is open as of its run's end; detail `{ open, diff }`.
- During an open escalation `step` returns only `record_evidence` and, if `escalated` was written without its `waiting`, `ask escalation`.
- `step` order: closed → nothing; policy `if` false → `close skipped`; a done goal holds → `close`; escalation rejected → `close abandoned`; `record_evidence`; open escalation; fixed escalations one at a time; crash retry or answered question; then planning.
- Plan reasons: `due, never produced`; `due, stale (<key> changed: <old> → <new>)`; `due again after rework <run>`; `due again after escalation`; `failed (<text>), rework k of N`; `rejected ("<note>"), rework not counted`; `retry after crash of <run>`; `retry after the owner answered <run>`. Escalation reasons: `rework limit N reached: <goal> failed (<text>)`; `run <run> stopped at the time limit (2 s)`; `run <run> stuck: <note>`; `run <run> crashed twice in a row for <goal>`; `run <run> ended waiting without a question`; `<goal> failed (<text>), no rework`; `<goal> waited 3d for the owner|the world (<describe>)`.
- One read of each journal-level lifecycle: `src/kernel/history.ts` gives `runPhase`, `issuePhase`, `questions`/`openQuestions` and `escalationApprovedFor`; everything else reads these. What only the state folder knows about a run (its process, the `done` marker, a refused launch) is the runtime's, not a phase.
- Replay (`replayDoors`) finishes every unfinished `door.requested` whatever the issue's state now; the lookup runs first. §7.4's "nothing else is crossed" is read as no new crossing. A goal the pinned graph no longer has replays with `versions: {}`.

### Doors, observe, tracker, forge

- Local tracker: `<repo>/<tracker.dir>/<n>.json` holding `{ title, body, labels, assignee, comments }`. A malformed file is listed as an error, never thrown, for §12's "skipped and listed".
- Local forge: `forge/prs/<n>.json` in the state folder: `{ number, issue, branch, base, title, body, state, draft, labels, comments, keys }`. Numbers are claimed with `O_EXCL`. An issue's PR is its latest one not closed, else its latest. `world merge` only sets the state.
- Local remote: the home's git remote, a bare repo on disk. The base is read from `refs/remotes/<remote>/<base>`.
- Door results: `result.summary` is the one-line receipt with raw ids; a failure has `result.error`, which is read as the failure text. An effect that throws fails the door with its message.
- The lookup runs before every effect, not only on replay. `replayed: true` marks a `door.finished` written by reconcile for an unfinished `door.requested`. `door.finished.cause` is its `door.requested` seq.
- Fault injection: `crossDoor`'s `afterEffect` hook runs right after an effect that was done and succeeded, before `door.finished`; `FLAIWHEEL_FAULT=<door>.after_effect` exits 137.
- `open-pr` resolves the local branch head once, then scans, records (`versions.head`) and pushes that exact sha, so a commit a live run makes meanwhile is never pushed unscanned. Its lookup also runs the forbid scan. It reuses the issue's open PR, else pushes first and then opens the PR. Title: the issue title; body per [pr-body.md](docs/wiki/decisions/pr-body.md). The forbid scan reads `<base>...<branch>` (each changed file's path and added lines), then the PR title and body.
- `update-branch` merges `versions.base` with `--no-ff` in the issue's worktree, then pushes the merge commit by sha. A merge over local commits the remote lacks fails (they would skip the forbid scan). Lookup: the branch contains the base sha and the remote branch is at the local head.
- `observed` is written when its key or value (canonical JSON) differs from the latest of that name. `branch` has nothing without the branch; `paths` sorted, `size` added plus deleted lines.
- Checks: a detached `git worktree add` of the newest commit on the branch whose tree is the one asked for, one folder per check, removed afterwards. `sh -c` in its own process group, SIGKILLed whole at the limit and at the end. A check runs agent-written code, so its env drops `FLAIWHEEL_RUN` and the state path variable and sets `FLAIWHEEL_CHECK`, and the CLI refuses every command then. Logs capped at 64 KB keeping the tail.
- The forbid scan reads diff header paths that git C-quotes or ends with a tab as the real path.

### Tick, runs, CLI

- Tick phases go over every open issue before the next phase (observe, reconcile, settle, launch, `waiting.md`). A run planned while settling starts in the same tick; one planned in the settle after a run starts on the next tick.
- New issues start only when the policies load without refusals; pinned issues go on regardless.
- A branch with nothing of its own is not observed until its first diff; once observed, an empty diff (a revert) is recorded like any change.
- Settle reads a blocked done goal's value again once it has been read, and re-reads a base flaiwheel moves itself (`story/*`) before deriving.
- Printing: one line per entry appended; entries an agent's own CLI calls append are printed after its run; agent output is indented `  | `, ending `[agent <run> exited <n>]` or `killed at the run time limit`. `nothing to do` only when the tick printed nothing new; repeated notes (`policies refused …`, `cannot launch …`) aren't new.
- The scripted harness reads `FLAIWHEEL_AGENTS`, else `.flaiwheel/agents.json`: scripts of steps `{cli}`, `{write}`, `{commit}`, `{sh}`, `{sleep}`, `{exit}`, keyed by goal; the k-th is counted over the matching `run.started` entries. No script left: `flaiwheel end ok` (SPEC §10.3: so a test scripts every run of a goal that delivers files).
- A run is a child in its own process group, its pid in `runs/<run>/pid`. Reconcile: the group gone → `run.crashed`; alive past `limits.time` → kill, `run.stopped`.
- The issue lock is `journals/<issue>.tick.lock` (O_EXCL, holder's pid), taken over from a dead pid under the journal lock. Owner commands don't take it; they append with the head check, and the tick handles a `JournalConflict` in every phase.
- Authority: an owner or world command is refused when `FLAIWHEEL_RUN`, `FLAIWHEEL_ISSUE` or `FLAIWHEEL_BRIEF` is set, and when the caller is inside a live run or check whatever its env (process-group scan). Best-effort (R2).
- `waiting.md`: `# Waiting for you` (owner waits, open questions, escalations, newest first, each with its command), `# Waiting on the world`, `# Skipped issues (malformed)`.
- `status` shows a blocked goal by the `needs:` goals that don't hold, else its `on:` goals; a failed goal by its keyword, what failed, and the count. Once the issue has gone round (any run planned for a reason other than `due…`) the header ends `rework N of L`.
- `why <goal>`: the state, then a depth-first tree of what it waits for (`needs:`, then `on:`, then people-last), each once; the last line names what makes it true and the caller's part. Ends `… once these hold.` only when it lists blockers.
- From a run, a command that is neither agent nor owner is refused, exit 3; from the owner, an unknown command is a usage error (exit 2).
- `watch`: default 5000 ms, no tick limit, files re-read before every tick; prints each tick's lines except `nothing to do`, a repeated note only when it first appears.
- `policy explain|match|check|migrate`: list flags take arguments up to the next flag; `match` takes `1`, `#1` or `issue-1`; `check` exits 1 on refusals; `migrate` writes nothing when the graphs are equal and names `+`, `-`, `~` per goal.
- `--json`: `journal` the entries, `status` the issues or goals, `tick` `{ lines }`, every other command `{ code, out, err? }`; `watch --json` is a usage error.
- A run's `status` drops the owner's hints.
- A claude run's binary is `FLAIWHEEL_CLAUDE` (default `claude` on PATH); output `--output-format stream-json --verbose` to `runs/<run>/transcript.jsonl`, stderr to `runs/<run>/stderr.log`; env without `CLAUDECODE`/`CLAUDE_CODE_*`.

### Live runs: lessons that still constrain design

- **A run's work stops at its end** (live run 2). `flaiwheel end` records the branch head (`head-at-end`), appends `run.ended`, then kills the run's whole process tree, itself included: no grace, no final model turn. A backstop each tick (and right before a worktree door or a launch) kills an ended run still alive and withholds the issue's worktree doors meanwhile. Evidence is for the head at the end; later commits are observed after it as a new change.
- **Stop a run as a process tree, not a group** (live run 3): walk `ps` from the run's pid, SIGSTOP every member until nothing new turns up, then SIGKILL. A process re-parented away before the kill is not covered. Never signal pid 1.
- **Token counts** (live run 3): stream-json's `output_tokens` are placeholders; the `result` line is exact but a run stopped at `end` never prints it; Claude Code's session file holds each message's final usage. `run.cost` uses the `result` line, else transcript plus session file; any doubt (missing message, a subagent) writes no `run.cost`.
- **Briefs by reference** (live run 5): inlined briefs hit the size cut and lost the issue; a skill named in prose was ignored; the reviewer never saw the PR comment behind a change ([runs-skills-briefs.md](docs/wiki/decisions/runs-skills-briefs.md), D8).
- **Quote command text in single quotes** in briefs and skills: in double quotes a backtick is command substitution.
- An open PR comment is quoted as data with its id (SPEC §10.2's brief: `comment c1 (data): "…"`).

### Golden runner

- The runner and its scenario format are in `test/golden/README.md`. Expected files are transcribed by hand from GOLDENS.md; the test never writes them. `FLAIWHEEL_GOLDEN_ACTUAL=<dir>` dumps the actual outputs.
- Normalisation (§15): the starting base commit is `C0` and its tree `T0`; every other id is named by first appearance in the printed outputs. A 40-hex word's kind is what git says (commit `C`, tree `T`); a 40-hex non-object is a diff id `D`; 64 hex is a text hash `H`. A shorter hex word is renamed only as a prefix of a known id.
- `…` follows GOLDENS.md: a line of only `…` stands for zero or more lines (`  | …` for agent-output lines only); a `…` inside a line stands for any text. Lines are aligned with the fewest unmatched lines; a paper command line (`$ …`) is an anchor that costs more to leave unmatched than any other line.
- Transcript blocks: `$ <command>`, stdout, stderr, `[exit N]` when N ≠ 0. A `world:` step shows `$ world: <label>` and no output unless it fails. `advance` shifts the clock (`FLAIWHEEL_NOW`) rather than freezing it.
- The `issue` assertion reads the local tracker's issue file (labels, number of comments).
- `known-differences.md` tolerates exactly the listed lines per expected file; a listed line that stops differing fails too.
- 17's `$ flaiwheel tick       (4 days later)` is a paper annotation: the expected file has `$ flaiwheel tick` after an `advance: 4d` step.

## Spec questions

- **Which question an answer answers:** SPEC §6's `answered { text }` doesn't say, and §7.4 allows more than one open. The code pairs each answer with the newest question open when it was written. Open: add `run` (or the question's seq) to `answered` and an optional `<run>` to `flaiwheel answer`, or keep the derived pairing.
- **The committing run's worktree shares more than the remote:** SPEC §10.3 says the `commits: true` worktree "shares the home clone's remote". It also shares config, hooks and refs. A run can set config (`core.fsmonitor`, a clean filter) that runs inside flaiwheel's own `git status`/`git diff`, plant a hook that runs at a door's push from the home clone and in the owner's own git sessions, and move other issues' `story/*` branches (probe `docs/evidence/git-isolation-probe/`; husky's `npm install` sets `core.hooksPath` by accident). Open: one repository per issue, fetched from (commit-isolation.md §2), norn-style detection, or say so in §10.3.
- **Files SPEC §14's layout doesn't list:** `adapters/tracker.ts`, `forge.ts`, `remote.ts`, `registry.ts`, `remote-local.ts`, `run-hooks.ts` and `vocab/context.io.ts`. Open: list them, or read §14 as indicative.

## Rulings

Each lives in its ADR under [docs/wiki/decisions/](docs/wiki/decisions/): [goal-policies.md](docs/wiki/decisions/goal-policies.md), [goals-and-executors.md](docs/wiki/decisions/goals-and-executors.md), [runs-skills-briefs.md](docs/wiki/decisions/runs-skills-briefs.md) (probes and live run 5 in [docs/evidence/](docs/evidence/)), [pr-body.md](docs/wiki/decisions/pr-body.md), [limits-rework-and-time-only.md](docs/wiki/decisions/limits-rework-and-time-only.md).
