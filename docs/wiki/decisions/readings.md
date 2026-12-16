# Readings and lessons: why the code is as it is where no ruling says

Status: readings taken by the build where a ruling left a detail open (the simplest one each time; each awaits the owner's check), and lessons from live runs that still shape the code. Moved here from SPEC's "Readings taken" and NOTES' "Live runs" on 2026-12-15 ([docs-layout.md](docs-layout.md)). The tests pin what each does; this page says why.

## Readings

| Reading | Why |
|---|---|
| A copy is a fresh `git init` fetching the head and base commits by sha, not `git clone --shared` | `--shared`'s alternates point back into the home's `.git`: a path out of the copy |
| The file tools are denied by path on the home, the state's `journals/`, `forge/`, `worktrees/` (copy runs) and the run's `bin/` and `pid`, not on the state as a whole | a deny rule can't carve `out/` out of a denied folder |
| `findings.json` is `{ raised: [{ title, blocking }], resolved: [fid] }`; flaiwheel numbers `F<n>` and stamps the run's diff | the agent never writes a diff id or picks a number |
| `end ok` writes the finding entries (author `agent:<run>`) before `run.ended`, which carries each delivered file's sha256 | the kernel reads the hash from the journal; no fill step |
| `run.started.executor` is the `by:` name as written; `harness` and `model` are those of the definition that ran | briefs, `status` and `history.md` print the policy's name, and the fallback stays visible |
| `default` is needed only when a `by:` name is undefined | a home that names every executor it uses needs none |
| `run.planned.goal` is the goal the run works on; `from` names the goal whose failure sent it | a rejected `spec-approved` plans a run of `spec` |
| `status`'s header shows `rework N of M` only once the issue has gone round | a crash retry or a rejection visibly doesn't count |
| The scripted harness's "none left" is `end ok` with nothing done | the harness invents no file; a test scripts every run of a goal that delivers files |
| A rejected approval with several `redo-when:` targets reworks the goal behind the first as written | one rule, no choice to make |
| `repo:` is required for a github tracker or forge | one rule, no parsing of the remote's URL |
| R17's "reason `merged`" is a close by a done goal that waits for `pr-merged`, whatever its name | a home's own policy cleans up as the built-ins do |
| Cleanup keeps a branch checked out in another worktree, and reads the remote-tracking ref as last fetched | git can't delete it; cleanup does no fetch of its own |
| A world wait closes when a goal it stands on has newer evidence; an owner's wait stays pinned to its versions | `merged` waits anew after a base move; `ready-approved` is not asked again (GOLDENS 11) |
| R18: only a whole list withdraws (a failed `gh`, a list at its limit or an entry with no number withdraws nothing); a malformed issue is on the list | a flaky read never closes an issue |
| Any close stops a live run (`run.stopped { reason: closed }`), not only a withdrawal | a merge during a rework run stops it too |
| `run.started.setup` carries a `reason` beside `{ ok, log }` | the brief's `Setup failed (<reason>)` line stays a function of the journal |
| Setup's left-changes check compares `git status` lines | a path already dirty before setup and changed again is not caught: accepted |
| A copy's header holds the sha256 of the built-in as shipped; the drift diff compares the current built-in with the copy without its header | the header is never a difference |
| A visible issue's policy lookup takes, in order: assigned to the owner (`not assigned to <owner>`), then its policy labels (`no policy label`, `two policy labels: <labels>` in the tracker's label order, `<label>: no such policy`); a refused policy is no policy | one reason per idle issue, the first that holds |
| The local tracker lists a malformed issue file as an error even without knowing its labels | a malformed file is still there, as before; it can't say whether it is visible |
| A visible issue that never started is started on a later tick when its labels or assignee come right: its new `observed issue`, then `issue.started` | GOLDENS 23's second tick |
| `policy check` lists each policy with its label (`label policy:<name>`) where it listed its `starts`; its `goal-differs` warning compares goals by sort (the verb, and for `make:` its first output: code, findings or files) | the sorts `redo-when:` already names |
| `policy match` says `not visible: no flaiwheel label` for an issue the tracker doesn't list, else `-> <policy>` or `idle (<reason>)` | one line, as the tick would decide |
| A run still live when the policy finishes stops, as at a close: `run.stopped` with the new reason `idle`; a planned run isn't launched. A run stopped `idle` escalates nothing (only a `time` stop does), and `history.md` says why it stopped | a finished policy is idle, and idle stops the live run |
| A finished issue observes only its issue: no `base`, branch or wait reads, so nothing about it is written until it leaves the list | nothing it would observe can move it |
| The local tracker's issue file has an optional `closed: true`; `world merge` sets it when the PR body has a line `Closes #<n>.` naming an issue file, and says `merged PR #<n>, closed issue #<n>` | GitHub's own close; the footer open-pr writes |
| `status` shows an issue that never started with policy `-` and its idle reason from its latest `observed issue` (else `open`); `status --json` gains `finished` (the done goal, or null) | GOLDENS 10 and 23's list |

## Lessons from live runs

- **A run's work stops at its end** (live run 2). `flaiwheel end` records the branch head, appends `run.ended`, then kills the run's whole process tree, itself included: no grace, no final model turn. Evidence is for the head at the end; later commits are a new change.
- **Stop a run as a process tree, not a group** (live run 3): walk `ps` from the run's pid, SIGSTOP every member until nothing new turns up, then SIGKILL. Never signal pid 1.
- **Token counts** (live run 3): stream-json's `output_tokens` are placeholders, and a run killed at `end` never prints its `result` line, so `run.cost` reads Claude Code's session file; any doubt writes no `run.cost`.
- **Briefs by reference** (live run 5): [runs-skills-briefs.md](runs-skills-briefs.md) D8.
- **Quote command text in single quotes** in briefs and skills: in double quotes a backtick is command substitution.
- Live runs 6 to 8 found the bugs behind R8, R9 and R14–R18 ([rebuild-rulings.md](rebuild-rulings.md); findings in [docs/evidence/](../../evidence/)).
