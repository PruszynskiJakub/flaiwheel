# Golden runner

`bun test test/golden` plays every `scenarios/<NN-name>/` through the CLI only (`bun src/cli.ts …` subprocesses) and
compares its normalised outputs with expected files **written by hand from docs/GOLDENS.md**. The test never writes
expected files. `FLAIWHEEL_GOLDEN_ACTUAL=<dir> bun test test/golden` dumps each scenario's actual outputs (and
`names.json`, real id → normalised name) to `<dir>/<NN-name>/` for reading.

All 23 scenarios match their paper today, with no tolerated line; `known-differences.md` files hold notes and the
`## facts` each scenario asserts.

**A golden file is accepted only after a person has read it**. An expected file is transcribed from the
paper, never copied from the program's output; when the program and the paper differ, a person decides which is
wrong (below, `known-differences.md`).

Files: `runner.ts` (setup, steps, facts), `normalize.ts` (ids and paths), `compare.ts` (`…` matching, diff, known
differences), `golden.test.ts` (one test per scenario dir); the pure comparison is tested in `test/unit/golden-compare.test.ts`.

## A scenario directory

The directory is named `<NN>-<name>` after the GOLDENS.md scenario (`01-story-happy` … `23-policy-label-mistakes`).

| File | |
|---|---|
| `scenario.json` | setup overrides and steps (below) |
| `agents.json` | the scripted harness's scripts, keyed by goal (below). Optional: with no file every run ends ok at once. |
| `transcript.txt` | expected, always: every step's block as GOLDENS.md prints it |
| `<name>` | expected output of a step with `"out": "<name>"`, or a `snapshot` of `waiting.md` |
| `known-differences.md` | optional: paper-vs-program differences tolerated, exactly these |

Every file in the dir other than `scenario.json`, `agents.json`, `known-differences.md`, `README.md` is an expected file;
each must be produced by the scenario and each output must have one.

### Shared setup (GOLDENS.md "How to read this"), done before the steps

A temp dir `<tmp>` with `remote.git` (bare, branch `main`), `repo/` cloned from it (the home), and `state/`, the state
folder outside the home (`FLAIWHEEL_STATE`, so the state prints as `<tmp>/state`). The repo's first commit `C0` (tree
`T0`), pushed to `origin/main`, holds:

- `test.sh` = `grep -qx ok ok.txt`;
- `.flaiwheel/repo.yaml` = GOLDENS' repo.yaml (`test/helpers/load.ts` `REPO`): `owner: you`, `checks: { tests: sh
  test.sh }`, and executors `coder`, `reviewer`, `writer`, each `{ harness: scripted }`, so every `by:` name of the
  built-ins resolves to an entry of its own (no fallback, no `default`);
- `.flaiwheel/policies/<file>` for each entry of `policies`, and every entry of `files`.

Issues go to the local tracker (`repo/issues/<n>.json`, uncommitted). Commands run with cwd `repo`, `HOME=<tmp>`,
`FLAIWHEEL_STATE=<tmp>/state`, `FLAIWHEEL_AGENTS=<scenario>/agents.json`, and no other `FLAIWHEEL_*` or `GIT_*` from
the caller. The home is found from the cwd; a run's env doesn't name it (its `flaiwheel` shim does).

### scenario.json

```json
{
  "description": "GOLDENS.md scenario N, name: …",
  "policies": { "story.yaml": { "copy": "story", "replace": { "<a line of the built-in>": "<its new line(s)>" } } },
                                                    // optional: home policies, .flaiwheel/policies/<file>: a text, or a
                                                    // copy of a built-in as `policy copy` writes it (header line
                                                    // included) with exact lines replaced (GOLDENS shows only those)
  "repo":     "owner: you\n…",                                             // optional: replaces repo.yaml
  "files":    { "notes.txt": "…" },                                        // optional: more files in C0
  "issues":   { "1": { "title": "Add ok file", "labels": ["flaiwheel"], "assignee": "you", "body": "…" } },
                                                    // optional: replaces the default issue #1 (title "Add ok file",
                                                    // labels [flaiwheel, policy:story], assignee you, body "Please add ok.txt.");
                                                    // labels default to [], assignee to null, body to ""
  "steps": [ … ]
}
```
(No comments in the real file: it is plain JSON.) A home policy added mid-flight (GOLDENS 16) is an `edit` step, not
`policies`; its `content` takes the same two forms.

Steps, played in order:

| Step | Does | Transcript block |
|---|---|---|
| `{"tick": n}` | `flaiwheel tick`, n times | `$ flaiwheel tick` + output, one block per tick |
| `{"tick": 1, "fault": "open-pr.after_effect"}` | the tick with `FLAIWHEEL_FAULT` | `$ FLAIWHEEL_FAULT=open-pr.after_effect flaiwheel tick` + output + `[exit 137]` |
| `{"owner": ["approve", "issue-1", "spec-approved"]}` | an owner command (any CLI args: `status`, `journal`, `policy explain …`, `policy copy …`, `policy check`, `policy migrate …`, `reject … --note "…"`) | `$ flaiwheel <args>` (an arg with spaces in `"…"`) + output |
| `{"world": ["merge", "1"], "label": "merge PR 1"}` | `flaiwheel world <args>` (`merge <pr>`, `comment <pr> <text>`, `resolve <pr> <comment>`, `ci <pr> <name> pending\|passed\|failed`, `push-base <file> <content>`) | `$ world: <label>` (default: the args joined by spaces); its output is shown only on a non-zero exit |
| `{"issue": 1, "labels": ["flaiwheel", "policy:hotfix"]}` · `{"issue": 1, "assignee": null}` | sets the local tracker issue's labels, or its assignee (`null`: none), in its file | `$ issue: #1 labels flaiwheel, policy:hotfix` · `$ issue: #1 assignee none` |
| `{"edit": {"path": ".flaiwheel/policies/story.yaml", "content": "…"}}` | writes the file in the home's checkout (uncommitted) | none |
| `{"advance": "4d"}` | moves the clock: from now on every command gets `FLAIWHEEL_NOW` = real now + the total advanced (`s m h d`) | none |
| `{"snapshot": "waiting.md", "as": "waiting-1.md"}` | the state's `waiting.md` now, normalised, is compared with expected file `waiting-1.md` | none |
| `{"fact": …}` | asserts a fact directly (below); a failing fact fails the test | none |

`tick` and `owner` steps may add `"out": "<file>"`: that command's output (the block without its `$` line) is also
compared with expected file `<file>` (for `explain`, `status`, `journal`, `why` the paper shows on its own).

A block is the command line, then stdout, then stderr, then `[exit N]` when N ≠ 0. Blocks are separated by one blank
line; the file ends with a newline. Agent output inside a tick is the program's (`  | …`).

### agents.json

`{ "<goal>": [script, …] }`: per goal name, a queue of scripts; the k-th run of a goal started in the state (counted over
every journal) plays script k (GOLDENS 10's `answer` run 2 is issue #2's). None left:
`flaiwheel end ok` with nothing done. A script is a list of steps:

| Step | Does | Agent output |
|---|---|---|
| `{"cli": ["end", "ok"]}` | a `flaiwheel` command, through the run's shim | `$ flaiwheel …`, its output indented |
| `{"write": {"path": "$FLAIWHEEL_OUT/spec.md", "content": "…"}}` | a path starting `$FLAIWHEEL_OUT/` is written in the run's `runs/<run>/out/` (a delivered file); any other path in the run's workspace (the worktree for a `make: $code` goal, the copy for any other) | `write <path as written> (<n> bytes)` |
| `{"commit": "msg"}` | `git add -A && git commit` in the workspace | `commit "msg"` |
| `{"sh": "cmd"}` | `sh -c cmd` in the workspace, with the run's env (`$FLAIWHEEL_BRIEF`, `$FLAIWHEEL_OUT`, …) | `$ cmd`, its output indented |
| `{"sleep": ms}` · `{"exit": code}` | waits · exits | `sleep <ms> ms` · none |

The GOLDENS defaults: `spec` writes `$FLAIWHEEL_OUT/spec.md` (69 bytes) and ends ok; `code` runs `flaiwheel brief`,
writes `ok.txt`, commits "add ok.txt", runs `flaiwheel check tests` and ends ok; `review` writes
`$FLAIWHEEL_OUT/findings.json` as `{"raised":[],"resolved":[]}` and a newline (28 bytes) and ends ok; `description`
writes `$FLAIWHEEL_OUT/pr.md` (44 bytes) and ends ok. A script that must show the brief said something writes its
file only when `grep -q '<text>' "$FLAIWHEEL_BRIEF"` holds (13, 14), so the transcript's hash or diff fails otherwise.

### Facts

Each may carry `"note"`, shown on failure; `issue` defaults to `issue-1`. `<state>` and `<repo>` in a `path` (and in
its `contains`/`lacks` texts) are replaced by the real paths.

| Fact | Asserts |
|---|---|
| `{"fact": "waiting-md", "contains": [..], "lacks": [..], "empty": true}` | the state's `waiting.md` text (not normalised) |
| `{"fact": "prs", "count": 1, "states": ["merged"], "lacks": ["…"], "contains": ["…"]}` | the local forge's PRs (states in PR order; no PR title or body holds a `lacks` text; the last PR's body holds each `contains` text) |
| `{"fact": "runs", "issue": "issue-1", "goals": ["spec", "code"], "executors": ["writer", "coder"], "workspaces": ["copy", "worktree"], "harnesses": [..], "models": [null, ..]}` | the `run.started` entries in order: their goals, and each other list when given |
| `{"fact": "ended", "run": "issue-1-r1", "files": ["spec.md"]}` | that run's `run.ended` names exactly these delivered files (`[]`: no `files` key), each the sha256 of `runs/<run>/out/<file>` |
| `{"fact": "journal", "issue": "issue-3", "exists": false}` · `{"fact": "journal", "count": 29}` · `{"fact": "journal", "kind": "escalated", "count": 1}` · `{"fact": "journal", "kind": "evidence", "goal": "tests", "count": 1}` | the journal's existence, length, or count of one kind (of one goal, with `goal`) |
| `{"fact": "remote", "branch": "story/issue-1", "atLocal": true, "merge": true, "containsBase": true, "files": ["ok.txt"]}` | a branch on the bare remote (default `story/<issue>`): at the local branch's head, a merge commit, containing the remote's `main`, changing exactly `files` against its merge base with `main` (the PR's diff) |
| `{"fact": "path", "path": "<state>/runs/issue-1-r1/out/spec.md", "exists": true}` · `{"fact": "path", "path": "<state>/runs/issue-1-r2/brief.md", "contains": [".."], "lacks": [".."]}` · `"empty": true` · `"copyOf": "story"` | a path exists / is missing / is an empty dir / is a file holding each `contains` text and no `lacks` text / is the built-in's copy as `policy copy` writes it, byte for byte |
| `{"fact": "issue", "number": 1, "labels": [], "comments": 1}` | the local tracker's issue: its labels (in order) and how many comments (`{author, text}`) it has |

After the steps the runner checks every brief in `runs/` (GOLDENS setup): at most 4096 bytes; its
Rules and How to end whole; each skill hint line exactly `Use the [flaiwheel:]<name> skill.` (a brief may have none:
triage, a goal with no `skills:`); no `SKILL.md` and no `Done when` anywhere.

## Expected files

Transcribe from GOLDENS.md by hand; never copy the program's output. Ids are normalised as the paper writes them
(normalize.ts): the starting base is `C0`/`T0`; every other 40-hex git commit is `C1, C2, …`, tree `T1, …`, a 40-hex
non-object (a patch id) `D1, …`, a 64-hex text hash `H1, …`, numbered by first appearance in the outputs in the order
they were printed (a short hex prefix of a known id gets its name). The temp dir is `<tmp>`, so the state is
`<tmp>/state`. Numbering is by first appearance in the printed output, so an id the paper counts but never prints (a
base commit's tree, say) shifts later numbers; write the paper's numbers and record the difference.

`…` as GOLDENS.md uses it:
- a line that is only `…` after spaces and `|` (`…`, `  |   …`), or `…` followed by two spaces and a comment
  (`…  as story-happy up to the review`), stands for zero or more lines; with a `|` before it, only agent-output lines
  (starting `  |`); without one it may cover whole blocks the paper leaves out;
- a `…` inside a line stands for any text in that line (`tests passed at T1 (…)`).

Where the paper shows only part of a run, the scenario still plays every step; put `…` where the paper leaves lines
out. Agent output is the exception the paper states ("most of it is left out here"): where the paper leaves agent
lines out without a marker, write `  | …` there; the agent lines it does show must still appear, in order. "As
story-happy up to …" is written out from GOLDENS 1's lines.

Lines are aligned with the fewest unmatched lines, but a paper command line (`$ …`) is an anchor: it is matched to
the program's copy of that command whenever one is there, so a `…` never swallows the next block, and the diff shows
the lines that really differ, block by block. Where the paper writes prose instead of output (`$ flaiwheel tick       (4 days later)`), write the closest
literal reading and say so in `known-differences.md`'s notes.

## known-differences.md

When the program and the paper differ, investigate: a runner bug is fixed in the runner; a program bug is fixed in
`src/` with a unit or integration test (never by changing the golden); a paper error stays in the expected file as the
paper has it, and the difference is listed here and in NOTES.md "Spec questions" with its verdict. Format:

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
tolerated; an unlisted difference, or a listed one that no longer occurs, fails it. Other text (verdicts, `## notes`,
a `## facts` section saying how each paper assertion is checked) is prose and ignored.
