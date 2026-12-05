# Golden runner (SPEC §15)

`bun test test/golden` plays every `scenarios/<NN-name>/` through the CLI only (`bun src/cli.ts …` subprocesses) and
compares its normalised outputs with expected files **written by hand from docs/GOLDENS.md**. The test never writes
expected files. `FLAIWHEEL_GOLDEN_ACTUAL=<dir> bun test test/golden` dumps each scenario's actual outputs (and
`names.json`, real id → normalised name) to `<dir>/<NN-name>/` for reading.

Files: `runner.ts` (setup, steps, facts), `normalize.ts` (ids and paths), `compare.ts` (`…` matching, diff, known
differences), `golden.test.ts` (one test per scenario dir), `compare.test.ts`.

## A scenario directory

| File | |
|---|---|
| `scenario.json` | setup overrides and steps (below) |
| `agents.json` | the scripted harness's scripts: `{ "<capability or capability/skill>": [script, …] }`, the k-th run of a capability (over the whole home) plays script k; none left: `end ok`. A script is a list of steps: `{"cli": [args]}` (a `flaiwheel` command), `{"write": {"path", "content"}}` (relative to the run's cwd: the subject folder for writer/decider, the worktree for builder, the snapshot for judge), `{"commit": "msg"}` (`git add -A && git commit`), `{"sh": "cmd"}`, `{"sleep": ms}`, `{"exit": code}`. Optional (no file: every run ends ok at once). |
| `transcript.txt` | expected, always: every step's block as GOLDENS.md prints it |
| `<name>` | expected output of a step with `"out": "<name>"`, or a `snapshot` of `waiting.md` |
| `known-differences.md` | optional: paper-vs-program differences tolerated, exactly these |

Every file in the dir other than `scenario.json`, `agents.json`, `known-differences.md`, `README.md` is an expected file;
each must be produced by the scenario and each output must have one.

### Shared setup (GOLDENS.md), done before the steps

A temp dir `<tmp>` with `remote.git` (bare, branch `main`), `repo/` cloned from it, `home/` (`FLAIWHEEL_HOME`). The
repo's first commit `C0` (tree `T0`), pushed to `origin/main`, holds `test.sh` = `grep -qx ok ok.txt`,
`.flaiwheel/repo.yaml` = `owner: you` + `checks: { tests: sh test.sh }`, `.flaiwheel/crew.yaml` = every capability
`{ harness: scripted }`, `.flaiwheel/team.yaml` if `team` is given, and `files`. Issues go to the local tracker
(`repo/issues/<n>.json`, uncommitted). Commands run with cwd `repo`, `HOME=<tmp>`, `FLAIWHEEL_HOME`, `FLAIWHEEL_REPO`,
`FLAIWHEEL_AGENTS=<scenario>/agents.json`, and no other `FLAIWHEEL_*` or `GIT_*` from the caller.

### scenario.json

```json
{
  "description": "GOLDENS.md scenario N, name: …",
  "team":   "overlays:\n  - limits: { rework: 1 }\n",      // optional: .flaiwheel/team.yaml
  "crew":   "staff: …",                                    // optional: replaces the all-scripted crew.yaml
  "repo":   "owner: you\nchecks: { tests: sh test.sh }\n", // optional: replaces repo.yaml
  "files":  { "notes.txt": "…" },                         // optional: more files in C0
  "issues": { "1": { "title": "Add ok file", "labels": ["flaiwheel"], "assignee": "you", "body": "…" } },
                                                           // optional: replaces the default issue #1 (title "Add ok file",
                                                           // labels [flaiwheel], assignee you, body "Please add ok.txt.")
  "steps": [ … ]
}
```
(No comments in the real file: it is plain JSON.)

Steps, played in order:

| Step | Does | Transcript block |
|---|---|---|
| `{"tick": n}` | `flaiwheel tick`, n times | `$ flaiwheel tick` + output, one block per tick |
| `{"tick": 1, "fault": "open-pr.after_effect"}` | the tick with `FLAIWHEEL_FAULT` | `$ FLAIWHEEL_FAULT=open-pr.after_effect flaiwheel tick` + output + `[exit 137]` |
| `{"owner": ["approve", "issue-1", "spec-approved"]}` | an owner command (any CLI args: `status`, `journal`, `policy explain …`, `reject … --note "…"`) | `$ flaiwheel <args>` (an arg with spaces in `"…"`) + output |
| `{"world": ["merge", "1"], "label": "merge PR 1"}` | `flaiwheel world <args>` | `$ world: <label>` (default: the args joined by spaces); its output is shown only on a non-zero exit |
| `{"edit": {"path": ".flaiwheel/team.yaml", "content": "…"}}` | writes the file in the repo checkout (uncommitted) | none |
| `{"advance": "4d"}` | moves the clock: from now on every command gets `FLAIWHEEL_NOW` = real now + the total advanced (`s m h d`) | none |
| `{"snapshot": "waiting.md", "as": "waiting-1.md"}` | the home's `waiting.md` now, normalised, is compared with expected file `waiting-1.md` | none |
| `{"fact": …}` | asserts a fact directly (below); a failing fact fails the test | none |

`tick` and `owner` steps may add `"out": "<file>"`: that command's output (the block without its `$` line) is also
compared with expected file `<file>` (for `explain`, `status`, `journal`, `why` the paper shows on its own).

A block is the command line, then stdout, then stderr, then `[exit N]` when N ≠ 0. Blocks are separated by one blank
line; the file ends with a newline. Agent output inside a tick is the program's (`  | …`).

Facts (each may carry `"note"`, shown on failure; `subject` defaults to `issue-1`):

| Fact | Asserts |
|---|---|
| `{"fact": "waiting-md", "contains": [..], "lacks": [..], "empty": true}` | the home's `waiting.md` text |
| `{"fact": "prs", "count": 1, "states": ["merged"], "lacks": ["INTERNAL-ONLY"]}` | the local forge's PRs (states in PR order; no PR title or body holds a `lacks` text) |
| `{"fact": "runs", "subject": "issue-1", "capabilities": ["writer", "builder", "judge"]}` | the `run.started` capabilities, in order |
| `{"fact": "journal", "subject": "issue-3", "exists": false}` · `{"fact": "journal", "count": 9}` · `{"fact": "journal", "kind": "escalated", "count": 1}` · `{"fact": "journal", "kind": "evidence", "goal": "tests", "count": 1}` | the journal's existence, length, or count of one kind (of one goal, with `goal`) |
| `{"fact": "remote", "branch": "story/issue-1", "atLocal": true, "merge": true, "containsBase": true, "files": ["ok.txt"]}` | a branch on the bare remote (default `story/<subject>`): at the local branch's head, a merge commit, containing the remote's `main`, changing exactly `files` against its merge base with `main` (the PR's diff) |
| `{"fact": "path", "path": "<home>/checkouts", "exists": true, "empty": true}` · `{"fact": "path", "path": "<home>/logs/x.log", "contains": ["<home>/checkouts/"], "lacks": ["…"]}` | a path (`<home>`, `<repo>` substituted) exists / is missing / is an empty dir / is a file holding each `contains` text and no `lacks` text (`<home>`, `<repo>` substituted by their real paths) |
| `{"fact": "issue", "number": 1, "labels": ["triage:accept"], "comments": 1}` | the local tracker's issue: its labels (in order) and how many comments it has |

## Expected files

Transcribe from GOLDENS.md by hand; never copy the program's output. Ids are normalised as the paper writes them
(normalize.ts): the starting base is `C0`/`T0`; every other 40-hex git commit is `C1, C2, …`, tree `T1, …`, a 40-hex
non-object (a patch id) `D1, …`, a 64-hex text hash `H1, …`, numbered by first appearance in the outputs in the order
they were printed (a short hex prefix of a known id gets its name). The temp dir is `<tmp>` (so the home is
`<tmp>/home`). Note: numbering is by first appearance in the printed output, so an id the paper counts but never
prints (a base commit's tree, say) shifts later numbers; write the paper's numbers and record the difference.

`…` as GOLDENS.md uses it:
- a line that is only `…` after spaces and `|` (`…`, `  |   …`), or `…` followed by two spaces and a comment
  (`…  comments, up-to-date, waiting ready-approved · diff D1`), stands for zero or more lines; with a `|` before it,
  only agent-output lines (starting `  |`);
- a `…` inside a line stands for any text in that line (`tests passed at T1 (…)`).

Where the paper shows only part of a run, the scenario still plays every step; put `…` where the paper leaves lines
out. Agent output is the exception the paper states ("most of it is left out here"): where the paper leaves agent
lines out without a marker, write `  | …` there; the agent lines it does show must still appear, in order.

Lines are aligned with the fewest unmatched lines, but a paper command line (`$ …`) is an anchor: it is matched to
the program's copy of that command whenever one is there, so a `…` never swallows the next block, and the diff shows
the lines that really differ, block by block. Where the paper writes prose instead of output (`$ flaiwheel tick       (4 days later)`), write the closest
literal reading and list the difference.

## known-differences.md

When the program and the paper differ, investigate: a runner bug is fixed in the runner; a program bug is fixed in
`src/` with a unit or integration test; a paper error stays in the expected file as the paper has it, and the
difference is listed here and in NOTES.md "## Golden deviations" with its verdict. Format:

```markdown
# Known differences: NN-name

## transcript.txt
- `issue-1:23 runtime evidence review ok · diff D1, 0 open findings (issue-1-r4)`
+ `issue-1:22 runtime evidence review ok · diff D1, 0 open findings (issue-1-r4)`
Verdict: paper error (GOLDENS 5 numbering), NOTES.md Spec questions.
```

Under `## <expected file>`, each line `` - `…` `` is a paper line the program doesn't print and `` + `…` `` a program
line the paper doesn't have, the text between the first and last backtick, exact (after normalisation). The test
passes when the unmatched lines of that file are exactly the listed ones (as a multiset), and prints how many it
tolerated; an unlisted difference, or a listed one that no longer occurs, fails it. Other text (verdicts, a
`## facts` section) is prose and ignored.
