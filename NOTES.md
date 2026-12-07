# Notes

Readings taken where docs/SPEC.md leaves room, open questions, and where main's code is behind the SPEC. One bullet each. Settled owner rulings live in ADRs under [docs/wiki/decisions/](docs/wiki/decisions/); a new ruling goes here first, then into an ADR.

## Code behind SPEC

Branch `rebuild/spec-v1` rebuilt the code against SPEC v1; all 17 goldens match their paper with no tolerated line. What is still behind:

- **Several delivered files.** §5's combined hash over several files is computed by the runtime at settle (`needsTextHash`, ruling R7 in [rebuild-rulings.md](docs/wiki/decisions/rebuild-rulings.md)). Unit tests cover the kernel action and the hash; no built-in goal delivers more than one file, so no e2e test or golden runs the runtime path.
- **Not confirmed live.** Whether claude's `--disallowedTools` denies hold under `--dangerously-skip-permissions` (§10.3) waits for a live run; the code passes them as SPEC says.

The prototype's nested-repo checks, read-only copies and derived forbidden words (branch `experiment/capability-axes`) are not in v1.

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
- A home policy with a built-in's name replaces it; with no `starts` it keeps the built-in's (the `extends` rule), and the built-in it replaces is gone from the set, so the two never tie on precedence.
- Precedence is checked at load: two starting policies whose `issue` params could match one issue (not unlabelled-vs-labels, not two different literal assignees; `owner` may be anyone) with the same specificity (the number of labels) refuse the load.
- `if:` atoms take comma-separated arguments without nested parentheses; `labels(a, b)` needs all of them; `only-paths` is false with no changed paths; `size` is the number of changed lines; an unknown condition input makes an atom unknown (three-valued; `explain` shows `?`).
- Observe values: `pr-merged` is `open | merged | closed` (closed fails); `pr-comments-resolved` is `{ open: [comment ids] }`. Their `observed` names are `pr-merged` and `pr-comments`, as in the goldens.
- The flat graph gains `extends` (ancestors, nearest first, for the `extends` condition) and, on `approve` goals, `peopleLast`: the agent and check goals whose `on` shares a target (not `base`) with the approval, in graph order.
- `explain`: columns at the goldens' widths; a cell that runs into the next column pushes it two spaces on; on/needs wraps at its column width onto a continuation row (GOLDENS 15 byte for byte in `test/unit/explain.test.ts`). The notes column shows `if <cond> ✓|✗|?` for a goal with `if:`, then `rework <goal>`, `people last: after …`, `wait <limit>` for an observe goal without `rework`, and `skills: …` (separated by `; `). An off goal stays in the `needs` of the goals after it, since off counts as holding (GOLDENS 15). Limits print as written (`60m`).
- `policy check` and `policy match` have no golden; their formats are ours (`src/loader/report.ts`, `src/loader/match.ts`).
- Built-in policy files live in `src/policies/builtin/`; `src/config/read.ts` is the only IO around the loader.

### Deciding (`src/kernel/`)

- What it reads of the world: `issue` (`{ labels, assignee }`), `base` (key the base name, value its sha), `branch` (key the branch, value `{ diff | null, tree, head, paths?, size? }`). Goal `if:` condition inputs come from them. A goal `if` that is unknown (no paths yet) is not off. The policy `if` is evaluated on the `observed` entries before `issue.started`.
- Version keys: an evidence's `versions` are keyed by its `on:` goal (`code`, `spec`, …), `base`, and a door's own `tree` (update-branch) or `head` (open-pr). So a check's versions are `{ code: <tree> }`.
- Versions: the code's is the latest observed branch value (diff and tree), whoever moved it; a text's is the latest ok evidence's `version.text`; a check's and a findings goal's decision is its evidence entry id; an approval's is the `decided` id; a door's is the version its module names as its receipt (open-pr `head`, update-branch `base`), else its `door.finished` id; an observe goal's is its value (a string as is, else JSON). No file in `src/kernel/` names a door.
- Undo (SPEC §7.4, ruling R8 in [rebuild-rulings.md](docs/wiki/decisions/rebuild-rulings.md)): `src/kernel/undo.ts`. A door module declares `undo` (pure half: its effect and replay in words; IO half: `undo.lookup`/`undo.effect`); `DOOR_EFFECTS` routes a request with an undo key to it, so the runtime crosses and replays an undo through the same `crossDoor`/`replayDoors` with no change. The `cross_door` action carries `undo: true` for readers; the journal has no such field (the key tells). An undo is owed when the goal is blocked, due or failed and its last crossing (non-undo `door.finished`) is ok with no undo requested after it; it is returned alone, after `record_evidence` and before the open-escalation check. A failed undo escalates once (cause: its `door.finished`) while the goal doesn't hold; an approved escalation about it makes the undo owed again. A `waiting` is closed by an ok undo, after it, of any goal upstream of its goal through `needs:`/`on:` (transitively). The due reason after an undo is `due again after undo`.
- A door that moves the branch (`update-branch`) records `door.finished.versions` after the effect (the new tree). The `cross_door` action carries the versions before the effect; the runtime replaces the tree-based ones. Every door records its own version, so a replay after a crash still closes.
- A goal's evidence is the latest entry whose versions match the current ones (not only the very latest entry), so a revert brings older evidence back.
- Off counts as holding for `needs:` and for people last; a goal `on:` an off goal stays blocked (no version to read). The loader warns (`on-conditional`) when a goal is `on:` a goal whose `if:` it doesn't also carry.
- State precedence: off, blocked (incl. versions that have no id yet), producing (a run planned or live for the goal, a question unanswered, a door requested and not finished, an open wait at the current versions), then holds / failed / due from the evidence.
- Failure texts: `evidence.detail.summary`, else a findings goal's `detail.open` (`F1 open`), else `<goal> failed`; `door.finished.result.error`, else `result.summary`; a rejection's note; for observe goals the module's `describe(key, value)`.
- One rework per failure: a failure is handled once a run planned after it has ended (`run.ended` or `run.stopped`; a crash is retried, not an end). Then the goal is due again; an observe goal writes `waiting { who: world, versions: { <name>: <value> } }` and stays producing until a new value. A new value that still fails is a new failure.
- A failure without `rework:` is failed until its escalation is approved: once an `escalated` whose `cause` is that failure's seq is followed by an approving `decided escalation`, the goal is due again, so a door retries under the next key. An escalation about something else doesn't handle it. Likewise a run trigger (stuck, stopped, waiting, crash) is handled by an `escalated` with its end's seq as `cause`.
- Approving a rework-limit escalation lets that failure's rework go ahead even if the count still reaches the limit. `escalate` actions carry `cause`; the runtime writes it on `escalated`.
- Only a run a failure sends is `rework: true` and counts against `limits.rework`. A run a rejection sends is `rework: false` with `from: <approve goal>` (§7.2: not counted); a crash retry is `rework: false` with no `from`.
- Crash retries are planned with `rework: false`, the same goal, `cause` = the crash's seq. Crashes in a row are counted per goal since the last approved escalation.
- A run that ends `waiting` without a `question.asked` escalates. A question has no `waiting` entry, so no wait limit; the answer plans the goal again (`cause` = the `answered` seq), once no run is planned or live.
- `flaiwheel answer` names the question it answers in its reply (the newest open one, ruling R5); an older one stays open, is listed in waiting.md and gets the next answer.
- An observe goal with no observed value yet is `due` (`not observed yet`) but gets no `wait`. The runtime observes every observe goal that is neither off nor blocked before stepping, so a value exists by the next step.
- The `escalate` action is executed as both entries, `escalated` then `waiting { goal: escalation, who: owner }`. The separate `ask escalation` action only repairs a crash between the two writes.
- Wait limits apply to owner and world waits on goals while the goal is producing, not to the escalation's own wait. Stuck, stopped, crash and wait-limit triggers escalate once.
- `record_evidence`: versions are the run's `run.started.versions` (what it saw), else the current ones. A `files:` goal's hash comes from `run.ended.files`: with one file it is that file's sha256 (§5's one-file rule); with several the action carries `needsTextHash` (the file names) and the runtime computes §5's combined hash from the run's `out/` before appending (ruling R7). (A `"*"` key written by `end ok` would avoid this but changes the schema.) A run that commits with no branch value or an empty diff gets failed evidence `nothing committed`. A findings goal is ok iff no blocking finding is open as of its run's end; detail `{ open, diff }`.
- During an open escalation `step` returns only `record_evidence` and, if `escalated` was written without its `waiting`, `ask escalation`.
- `step` order: closed → nothing; policy `if` false → `close skipped`; a done goal holds → `close`; escalation rejected → `close abandoned`; `record_evidence`; open escalation; fixed escalations one at a time; crash retry or answered question; then planning.
- Plan reasons: `due, never produced`; `due, stale (<key> changed: <old> → <new>)`; `due again after rework <run>`; `due again after escalation`; `failed (<text>), rework k of N`; `rejected ("<note>"), rework not counted`; `retry after crash of <run>`; `retry after the owner answered <run>`. Escalation reasons: `rework limit N reached: <goal> failed (<text>)`; `run <run> stopped at the time limit (2 s)`; `run <run> stuck: <note>`; `run <run> crashed twice in a row for <goal>`; `run <run> ended waiting without a question`; `<goal> failed (<text>), no rework`; `<goal> waited 3d for the owner|the world (<describe>)`.
- One read of each journal-level lifecycle: `src/kernel/history.ts` gives `runPhase`, `issuePhase`, `questions`/`openQuestions` and `escalationApprovedFor`; everything else reads these. What only the state folder knows about a run (its process, the `done` marker, a refused launch) is the runtime's, not a phase.
- Replay (`replayDoors`) finishes every unfinished `door.requested` whatever the issue's state now; the lookup runs first. §7.4's "nothing else is crossed" is read as no new crossing. A goal the pinned graph no longer has replays with `versions: {}`.

### Doors, observe, tracker, forge

- Local tracker: `<repo>/<tracker.dir>/<n>.json` holding `{ title, body, labels, assignee, comments }`, each comment `{ author, text }`; `issue.md` quotes each with its author. The `comment` door posts with author `flaiwheel`. A malformed file is listed as an error, never thrown, for §12's "skipped and listed".
- Local forge: `forge/prs/<n>.json` in the state folder: `{ number, issue, branch, base, title, body, state, draft, labels, comments, keys }`. Numbers are claimed with `O_EXCL`. An issue's PR is its latest one not closed, else its latest. `world merge` only sets the state.
- Local remote: the home's git remote, a bare repo on disk. The base is read from `refs/remotes/<remote>/<base>`.
- Door results: `result.summary` is the one-line receipt with raw ids; a failure has `result.error`, which is read as the failure text. An effect that throws fails the door with its message.
- The lookup runs before every effect, not only on replay. `replayed: true` marks a `door.finished` written by reconcile for an unfinished `door.requested`. `door.finished.cause` is its `door.requested` seq.
- Fault injection: `crossDoor`'s `afterEffect` hook runs right after an effect that was done and succeeded, before `door.finished`; `FLAIWHEEL_FAULT=<door>.after_effect` exits 137.
- `open-pr` resolves the local branch head once, then scans, records (`versions.head`) and pushes that exact sha, so a commit a live run makes meanwhile is never pushed unscanned. Its lookup also runs the forbid scan. It reuses the issue's open PR, else pushes first and then opens the PR. Title: the issue title; body per [pr-body.md](docs/wiki/decisions/pr-body.md). The forbid scan reads `<base>...<branch>` (each changed file's path and added lines), then the PR title and body.
- `update-branch` merges `versions.base` with `--no-ff` in the issue's worktree, then pushes the merge commit by sha. A merge over local commits the remote lacks fails (they would skip the forbid scan; SPEC §8, ruling R9 in [rebuild-rulings.md](docs/wiki/decisions/rebuild-rulings.md)). Lookup: the branch contains the base sha and the remote branch is at the local head.
- `observed` is written when its key or value (canonical JSON) differs from the latest of that name. `branch` has nothing without the branch; `paths` sorted, `size` added plus deleted lines.
- A finding records the code's diff the run saw at launch (`run.started.versions` of its `on:` goal that makes code). A findings goal with no such `on:` (the grammar allows it) records `diff: ""`; it is not refused at load, since SPEC's refusal list doesn't name it.
- Checks: a detached `git worktree add` of the newest commit on the branch whose tree is the one asked for, one folder per check, removed afterwards. `sh -c` in its own process group, SIGKILLed whole at the limit and at the end. A check runs agent-written code, so its env drops `FLAIWHEEL_RUN` and the state path variable and sets `FLAIWHEEL_CHECK`, and the CLI refuses every command then. Logs capped at 64 KB keeping the tail.
- The forbid scan reads diff header paths that git C-quotes or ends with a tab as the real path.

### Tick, runs, CLI

- Tick phases go over every open issue before the next phase (observe, reconcile, settle, launch, `waiting.md`). A run planned while settling starts in the same tick; one planned in the settle after a run starts on the next tick.
- New issues start only when the policies load without refusals; pinned issues go on regardless.
- A branch with nothing of its own is not observed until its first diff; once observed, an empty diff (a revert) is recorded like any change.
- Settle reads a blocked done goal's value again once it has been read, and re-reads a base flaiwheel moves itself (`story/*`) before deriving.
- Printing: one line per entry appended; entries an agent's own CLI calls append are printed after its run; a detached run's entries written between ticks (`agent:<run>`, or a check's evidence asked by a run) are printed once at the next tick's start, after a print cursor `journals/<issue>.printed` (a state folder without one starts at the journal's end; entries a tick died before printing are skipped, GOLDENS 5); agent output is indented `  | `, ending `[agent <run> exited <n>]` or `killed at the run time limit`. `nothing to do` only when the tick printed nothing new; repeated notes (`policies refused …`, `cannot launch …`) aren't new.
- The scripted harness reads `FLAIWHEEL_AGENTS`, else `.flaiwheel/agents.json`: scripts of steps `{cli}`, `{write}`, `{commit}`, `{sh}`, `{sleep}`, `{exit}`, keyed by goal; the k-th run of a goal is counted over the `run.started` entries of that goal in every journal of the state (ruling R3). No script left: `flaiwheel end ok` (SPEC §10.3: so a test scripts every run of a goal that delivers files).
- A run is a child in its own process group, its pid in `runs/<run>/pid`. Reconcile: the group gone → `run.crashed`; alive past `limits.time` → kill, `run.stopped`.
- The issue lock is `journals/<issue>.tick.lock` (O_EXCL, holder's pid), taken over from a dead pid under the journal lock. Owner commands don't take it; they append with the head check, and the tick handles a `JournalConflict` in every phase.
- Authority: `FLAIWHEEL_CHECK` set → a check, every command refused; else `FLAIWHEEL_RUN` set and non-empty → `agent:<run>`; else the owner, whose commands are also refused from inside a live run's or check's process tree whatever its env (process scan, `src/runtime/confine.ts`). The authority table is one pure function (`src/runtime/authority.ts`). Best-effort (§10.4).
- How a run's commands find the home: the run's env doesn't name it (§10.3), so the shim `runs/<run>/bin/flaiwheel` sets `FLAIWHEEL_REPO` for the command it runs; the launcher and the claude harness drop `FLAIWHEEL_REPO` from the run's env, and a check drops it too. Outside a run the home is `FLAIWHEEL_REPO` when set, else the git toplevel of the cwd. `flaiwheel check` reads `checks` from the home's `repo.yaml`.
- `flaiwheel init` writes `.flaiwheel/repo.yaml` (`owner`: git `user.name`, else `$USER`; `tracker: { kind: local, dir: issues }`; `executors: { default: { harness: claude } }`; a commented `checks` example) and `.flaiwheel/policies/.gitkeep`, and no `.gitignore` line (rulings R2, R6). It refuses (exit 3, nothing written) when `repo.yaml` exists.
- A copy is a new repository at `copies/<run>/` holding the story branch's head (else the base) and the base commit, fetched by sha: no remote, hooks, alternates or reflog. Before the issue has a branch or an observed base, the base ref is resolved to a sha for the brief, and `run.started` prints `copy at <the base ref's tree>`.
- `flaiwheel end waiting` is refused unless the run asked a question first. A brief over 8 KB is refused at launch (`cannot launch`, nothing journalled).
- The claude harness's `available()` looks for its binary on the run env's PATH; the Stop hook's reason ends with §10.6's "…(or ask / end stuck --note)." suffix.
- `waiting.md`: `# Waiting for you` (owner waits, open questions, escalations, newest first, each with its command), `# Waiting on the world`, `# Skipped issues (malformed)`.
- `status` shows a blocked goal by the `needs:` goals that don't hold, else its `on:` goals; a failed goal by its keyword, what failed, and the count. Once the issue has gone round (any run planned for a reason other than `due…`: a rework, a crash retry, a rejection) the header ends `rework N of L`. A goal held by a rework run's evidence ends its row `· rework N of L` (§10.2); a crash retry's or a rejection's run doesn't.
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
- **Live run 6** (the SPEC v1 rebuild, real claude, throwaway home; findings in [docs/evidence/live-6/findings.md](docs/evidence/live-6/findings.md)): 14 issues, 99 runs, about 48M tokens, every issue to close. Found: a detached run's entries were never printed by `tick`/`watch` (an agent's question missed); `waiting` written before update-branch's new head was observed; `0 open findings` with notes open; a copy run offered `check`; a noisy `cannot launch` between `end` and the tree kill; a PR left ready while its base merge conflicted (R8, back to draft); update-branch over unpushed commits (R9). All fixed. Not fixed: cost (a mid-size coder run 1.5M tokens; writers ~150k mostly loading the user's env).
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

- **SPEC §10.2's review brief example** still lists `check <name>` on its Commands line. The brief offers `check` only to a `commits: true` goal: a check runs on the committed head (§9), which a copy run never changes (live run 6, finding 6). The command stays allowed (§9, §11). Update the example?
- **SPEC §13 doesn't list `journals/<issue>.printed`**, the tick's print cursor (how many of the issue's entries were printed; never in the journal), a state file like `journals/<issue>.tick.lock`. List it?

- **Files SPEC §14's layout doesn't list:** `src/config/` (`read.ts`, the loader's only IO), `src/policies/builtin/`; `runtime/` beyond §14's phases (`repo.ts`, `authority.ts`, `owner.ts`, `agent.ts`, `status.ts`, `why.ts`, `migrate.ts`, `init.ts`, `world.ts`, `confine.ts`, …); `adapters/` `tracker.ts`, `forge.ts`, `harness.ts`, `journals.ts`, `registry.ts`, `remote.ts`, `remote-local.ts`, `run-hooks.ts`; `vocab/` `context.io.ts`, `check.ts`, `check.io.ts`, `approve.ts`, `glob.ts`, `types.ts`; `util/` `clock.ts`, `proctree.ts`, `worktree.ts`. Kept. Open: list them, or read §14 as indicative.

## Rulings

Each lives in its ADR under [docs/wiki/decisions/](docs/wiki/decisions/): [goal-policies.md](docs/wiki/decisions/goal-policies.md), [goals-and-executors.md](docs/wiki/decisions/goals-and-executors.md), [runs-skills-briefs.md](docs/wiki/decisions/runs-skills-briefs.md) (probes and live run 5 in [docs/evidence/](docs/evidence/)), [pr-body.md](docs/wiki/decisions/pr-body.md), [limits-rework-and-time-only.md](docs/wiki/decisions/limits-rework-and-time-only.md), [rebuild-rulings.md](docs/wiki/decisions/rebuild-rulings.md) (the rebuild's rulings of 2026-12-07; R8 back to draft and R9 `update-branch` over unpushed commits, after the live run).
