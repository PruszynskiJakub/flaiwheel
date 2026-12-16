# Glossary

flaiwheel's words, each defined once, here. Code, CLI output, the journal, briefs, skills and docs use these and no others: a name that isn't here isn't flaiwheel's. This file says what each thing is; the tests and scenarios say how it behaves, the [decisions](docs/wiki/decisions/) why. A new word, or a new meaning for an old one, is an owner ruling and lands here first.

flaiwheel carries an **issue** through a **policy**, one at a time: a graph of **goals**, each of which must become true. An **AI goal** is made true by a **run** under the **executor** it names: in the issue's **worktree** when it makes code, else in a throwaway **copy**, and it hands back **delivered files**. flaiwheel makes a **check** true by running a command, an **action** by an outward effect; the world makes a **wait** true and the **owner** an **approval**. Everything that happens is an entry in the issue's **journal**, kept in the **state**, outside the **home**, and every decision is read from it.

## The model

Seen through domain-driven design. These lenses are for reading; none of them is a flaiwheel word, so none appears in code, CLI output or the journal.

| Lens | In flaiwheel |
|---|---|
| bounded context | flaiwheel is one: one name per thing, everywhere. The sections below are its modules. Git and Claude Code lend their words as they are (conformist: worktree, tree, commit; skill, hook, plugin). GitHub's are translated at the adapters ([below](#from-githubs-words)). |
| core | the policy language and the decider: goals, versions, staleness, people last. The rest serves them. |
| aggregate | the **issue**. Its journal is the consistency boundary: one append at a time, under a lock and a check of the head seq (`JournalConflict`: read again, decide again). |
| entities in it | runs (`<issue>-r<k>`), findings (`F<n>`), questions: each lives in its issue's journal only. |
| domain events | journal entries, each kind with the one author that may write it. |
| decider | `step`, pure, in `src/kernel/`. Its commands are **moves**; the runtime executes them and appends what happened. |
| projections | goal states, `status`, `why`, the brief and its input files, `waiting.md`: derived from the journal, never stored. |
| value objects | versions, the pinned graph, executor definitions. |
| anti-corruption layer | `src/adapters/`: tracker, forge, remote and harness turn the outside world into observed values and receipts. |

## Policies: what must be true

[POLICIES.md](docs/POLICIES.md) · `src/schema/`, `src/loader/`, `src/policies/builtin/`

| Word | Means |
|---|---|
| **policy** | What must be true for a kind of work: a named graph of goals, with `done` and `limits`. One complete file; none is built from another. An issue's **policy label** names the one it runs. |
| **built-in** | A policy shipped in flaiwheel: `story`, `hotfix`, `triage`. A home never edits one; it copies it. |
| **home policy** | A policy in the home's `.flaiwheel/policies/`. One with a built-in's name replaces that built-in whole. `flaiwheel policy copy` writes one from a built-in, under a header line holding the built-in's hash. |
| **drift** | A built-in that changed since a home policy was copied from it. `policy check` warns with a diff and changes nothing. |
| **goal** | One thing that must be true. Exactly one **verb** says how it is made true, and so its kind: an AI goal (`make:`), a check (`run:`), an action (`act:`), a wait (`wait-for:`) or an approval (`ask:`). |
| **AI goal** | A goal a run makes true. `make:` says what it delivers (`$code`, `$findings`, file names); `by:` names its executor. |
| **file goal** | An AI goal whose `make:` is file names only. Its version is the hash of its files. |
| **sort** | A goal's kind, with AI goals split by what they make: `code`, `findings`, `files`, `check`, `action`, `wait`, `approval` (`GoalSort` in `src/vocab/types.ts`). Each verb's `redo-when:` rule names the sorts of goal it may name ([POLICIES.md](docs/POLICIES.md)). |
| **check** | A command from `repo.yaml` `checks:`, run on a tree; and the goal that runs one (`run:`). |
| **action** | A goal flaiwheel makes true by an outward effect (`act:`): push and open a PR, update the branch, mark the PR ready, comment on the issue. Keyed, with a receipt; it may declare an undo. |
| **wait** | A goal the world makes true (`wait-for:`): flaiwheel watches a value (the PR merged, its comments resolved, its CI passed). |
| **approval** | A goal the owner makes true with `flaiwheel approve` (`ask: $owner`), or fails with `flaiwheel reject`. |
| **`$` word** | A word of flaiwheel's in a policy value (`$code`, `$open-pr`, `$change`, `$owner`, …). A bare word is the home's: a file, goal, check, executor or login. [POLICIES.md](docs/POLICIES.md) lists them. |
| **vocabulary entry** | The module behind one action, wait or thing an AI goal makes: a file in `src/vocab/` and a registry line, with a fixed interface. Adding one changes neither the decider nor the runtime core. |
| **requires** | The goals that must hold before a goal can be due. Order only. |
| **redo-when** | What a goal is redone on: the versions its evidence records (`$change`, `$files`, `$main`, `$branch`, goal names). Each verb allows only some; most have a default. |
| **if-fails** | The AI goal a failure plans a rework of. Without it, a failure escalates. |
| **done goal** | A goal in `done:`. When one holds on its own evidence, the policy is **finished**: the issue stays open and idle. |
| **limits** | `rework` (rework runs per issue), `time` (per run), `wait` (per wait for the owner or the world). Reaching one escalates. The counts and wait clocks start again after an approved escalation, a swap or a return from idle. |
| **graph** | A policy as loaded: flat, each goal with its effective `redo-when:`. **Graph order** is a topological order over `requires:`, ties in the order the goals are written. |
| **pin** | The whole graph an issue runs under, recorded in `issue.started`. A swap pins the new policy's graph, and `policy migrate` the current files' graph of the same policy; evidence carries over by goal name. |
| **load refusal** | A policy the loader won't take, naming the file, the goal and what to change. There are no load warnings. |

## Deciding: the issue and its journal

`src/kernel/` (pure), `src/journal/`

| Word | Means |
|---|---|
| **issue** | One piece of work from the tracker, carried through one policy at a time from start to close. Id `issue-<n>`, `<n>` the tracker's number. |
| **visible** | An open issue labelled `flaiwheel`: on the tracker's list. It **runs** when it is also assigned to the owner and has exactly one policy label; else it is idle. |
| **policy label** | `policy:<name>` on an issue: the policy it runs. A name that is no policy, or two policy labels, leave it idle and on the waiting list. |
| **swap** | A person changing an issue's policy label, at any time: a live run stops, the new policy's graph is pinned, and an open escalation is answered by it. Only a person swaps; flaiwheel never writes labels. |
| **idle** | An open, visible issue that runs nothing: unassigned, without one policy label that names a policy, or with its policy finished. Nothing escalates. A swap, or the missing label or assignment back, makes it run. |
| **journal** | The append-only record of one issue, `journals/<issue>.jsonl`. Every decision is read from it. |
| **entry** | One line of a journal: an envelope (`seq`, `at`, `author`, `cause`, …) and a kind with its data. |
| **author** | Who wrote an entry: `runtime`, `world`, `owner` or `agent:<run>`. Set by the entry point, never by an argument. |
| **evidence** | What says a goal held or failed, at which versions: an `evidence` entry (AI goals, checks), an `action.finished` (actions), a `decided` (approvals), the latest observed value (waits). |
| **version** | The fingerprint of what something made: the code's; a **text**'s (one sha256 over a file goal's files); a **decision** (its evidence or `decided` entry); an action's receipt; a wait's observed value; and the base sha. Each goal has its own. |
| **the code** | The issue's branch as flaiwheel last read it, whoever moved it: its diff id (`$change`), its tree (`$files`) and its head commit (`$branch`). |
| **diff id** | The patch id of the branch's diff against its merge-base with the base, without context lines: a clean merge of the base keeps it, a conflict resolution changes it. |
| **stale** | Evidence whose versions are no longer the current ones; its goal is due again. |
| **goal state** | Derived from the journal on every call, never stored. **blocked**: a goal it requires doesn't hold. **due**: not blocked, and no evidence at the current versions. **producing**: a run, an action or a wait is under way for it. **failed**: its latest evidence at the current versions is a failure. **holds**: ok evidence at the current versions, and every goal it requires holds. |
| **step** | `step(entries, graph, now) → moves`: the one place flaiwheel decides. No IO, no clock but `now`. |
| **move** | What `step` returns for the runtime to execute: `close`, `escalate`, `ask`, `wait`, `run_check`, `take_action`, `plan_run`, `record_evidence`. Only what the journal doesn't already show. |
| **fixed behaviour** | What `step` does that no policy writes: record an ended run's evidence, retry a crash, escalate at a limit, take an undo. |
| **people last** | An approval is due only once every check and AI goal sharing a `redo-when:` target with it holds, so the owner is asked about finished work. |
| **rework** | A run planned because a goal failed: of the goal its `if-fails:` names, or, for a rejected approval, of the goal that made what it approves. One per failure; `limits.rework` counts them, a rejection's excepted. |
| **escalation** | The owner is asked whether to go on: at a limit, after a stuck run, a second crash in a row, or a failure nothing reworks. Approved, or answered by a swap: counts and wait clocks reset. Rejected: the issue closes `abandoned`. While one is open, nothing goes on but undos. |
| **finding** | One item a `make: $findings` goal raised (`F<n>`, blocking or a note), open until such a goal resolves it. An open blocking finding fails the goal. |
| **question** | What a run asks the owner (`flaiwheel question`, then `flaiwheel end waiting`). `flaiwheel answer` answers the newest open one, and the goal is planned again. |
| **close** | How an issue ends, once: by leaving the tracker's list (the reason is the done goal that holds, else `withdrawn`), or `abandoned` (an escalation rejected). A closed journal never starts again. |
| **withdrawn** | The close of an issue that left the tracker's list with no done goal holding: closed or its `flaiwheel` label removed on GitHub, its file gone or its label removed on the local tracker. A live run stops; the PR and branch are left alone. |

## Runs: AI work

`src/runtime/` (`launch`, `workspace`, `brief`, `inputs`), `src/adapters/harness-*`, `src/plugin/`

| Word | Means |
|---|---|
| **run** | One agent session for one AI goal. Id `<issue>-r<k>`. Planned, started, then ended (`ok`, `waiting`, `stuck`), crashed or stopped. |
| **agent** | The AI in a run. Its commands (`brief`, `status`, `why`, `check`, `question`, `end`) write as `agent:<run>`. |
| **executor** | Who runs an AI goal: a harness and a model, or an ordered list of executors to fall back through. Defined in `repo.yaml` `executors:`, named by `by:`. |
| **harness** | The program that runs an agent: `claude` (Claude Code), or `scripted` (plays a script; for tests). |
| **workspace** | Where a run works: the worktree when its goal makes `$code`, else a copy. It follows from what the goal makes, never from the executor. |
| **worktree** | The issue's own checkout on its branch, `<state>/worktrees/<issue>`, where a `make: $code` run commits. Removed by cleanup. |
| **copy** | A throwaway repository for a run whose goal doesn't make `$code`: the head (or the base) commit in its own refs, no remote, no hooks, no path back to any clone of the owner's. Deleted after the run. |
| **setup** | The one command in `repo.yaml` `setup:`, run in every tree flaiwheel prepares (a check's checkout, a run's workspace) before anything runs there. |
| **delivered file** | A file an AI goal makes, named by its `make:` (`$findings` is `findings.json`), written to `$FLAIWHEEL_OUT`. Checked at `end ok`; per run, never overwritten. |
| **brief** | What a run is told at launch: a short map built by code from the journal, naming its job, the files to read and deliver, and the rules. The same state gives the same text; over 8 KB, the run doesn't launch. |
| **input file** | A file written into `runs/<run>/inputs/` at launch for the brief to name (`issue.md`, `rework.md`, `findings.md`, `diff.patch`, …). Never changed after. |
| **skill** | How an agent does its work: a Claude Code skill named by a goal's `skills:`, one hint line in the brief, loaded by the harness. It never changes where a run works or what it delivers. |
| **plugin** | flaiwheel's own skills, shipped as the Claude Code plugin `flaiwheel` (`src/plugin/`) and given to every claude run. |
| **hook** | What flaiwheel adds to a claude run's settings: `Stop`, which blocks ending without `flaiwheel end`, and a reminder of who the run is after a compact, a resume or a later prompt. |
| **outward commands** | The commands denied to every run: `git push`, `git remote`, `gh`, `curl`, `wget`, `ssh`, `scp`, `rsync`, `nc`, web fetch and search. Outward effects are actions'. |

## Effects and the world

`src/vocab/actions/`, `src/vocab/waits/`, `src/adapters/` (tracker, forge, remote, `gh`)

| Word | Means |
|---|---|
| **world** | What changes outside flaiwheel: the tracker, the forge, the remote, and the people on GitHub. What flaiwheel reads of it enters the journal as `observed` entries, author `world`. |
| **observed value** | The latest value flaiwheel read of something it watches (an issue's labels and assignee, the base sha, the branch, a wait's value), written only when it changes. |
| **tracker** | Where issues live: a folder of JSON files in the home (`local`) or a GitHub repository (`github`). |
| **forge** | Where PRs live: the state (`local`) or a GitHub repository (`github`). |
| **remote** | The plain git remote the branch is pushed to (`repo.yaml` `remote:`). |
| **base** | The branch issues merge into (`repo.yaml` `base:`, default `main`). Its head is the base sha, `$main` in `redo-when:`. |
| **branch** | The issue's branch, `story/<issue>`, checked out in its worktree. |
| **PR** | The issue's pull request: of those whose head is `story/<issue>`, the newest not closed, else the newest. |
| **PR comment** | An open comment on the PR: an unresolved review thread on GitHub, a `world comment` on the local forge. What `$pr-comments-resolved` waits on and a rework quotes. |
| **CI run** | One check run or commit status reported on the PR's head commit; what `$pr-ci-passed` waits on. |
| **key** | `<issue>/<goal>/<n>`: the n-th time a goal's action is taken (`undo-<n>` for its undo). Written in `action.requested` before the effect and `action.finished` after, so no effect is made twice. |
| **receipt** | What an action leaves to show its effect happened: the pushed commit, the PR, the comment. An action's version. |
| **replay** | On the next tick, an `action.requested` with no `action.finished` first looks for its effect and, if it happened, records `action.finished { replayed: true }`. |
| **undo** | The effect that takes an action's own back, taken when a goal it requires stops holding. In v1, only `mark-ready`'s: the PR back to draft. |
| **forbid scan** | `open-pr`'s search of the diff, the PR title and its body for the words `with: { forbid }` names. A hit fails the action. |
| **marker** | The hidden last line of a PR body on GitHub, holding the issue and the action keys, so the github forge keeps nothing in the state. |
| **merge** | Always the world's: flaiwheel never merges a PR. |

### From GitHub's words

The github tracker and forge (`src/adapters/*-github.ts`) translate; nothing past them uses GitHub's words.

| GitHub | flaiwheel |
|---|---|
| an open issue labelled `flaiwheel` | a **visible** issue, on the tracker's list |
| a label `policy:<name>` | a **policy label** |
| an issue closed, or its `flaiwheel` label removed | an issue that left the list: closed, **withdrawn** if no done goal holds |
| an unresolved review thread | a **PR comment** |
| a conversation comment | nothing: never read |
| a check run or commit status in `statusCheckRollup` | a **CI run** |
| a PR merged by a person | **merge**, the world's |

## Operating: home, state, tick

`src/runtime/tick.ts`, `src/cli.ts`, `src/runtime/authority.ts`

| Word | Means |
|---|---|
| **home** | The repo `flaiwheel init` ran in. It holds `.flaiwheel/` (`repo.yaml`, `policies/`), and issues change it. |
| **state** | flaiwheel's local folder, outside every repo, one per home (`FLAIWHEEL_STATE`): journals, worktrees, copies, runs, check checkouts, logs, the local forge, `waiting.md`. |
| **owner** | The one person who approves, answers and decides escalations (`$owner`; on GitHub, a login). A command run outside any run is the owner's. |
| **authority** | Who may write what: agent commands only from a live run, owner commands only from outside one, nothing from a check, `runtime` and `world` entries only by the runtime. A guard against mistakes, not a security boundary. |
| **tick** | One pass of the runtime over every open issue, in phases: **observe** the tracker and the world; **reconcile** (replay actions, catch crashed and overdue runs); **settle** (step and execute until nothing is left); **launch** planned runs; **cleanup**; rewrite the waiting list. `watch` ticks in a loop. |
| **cleanup** | After an issue closes, the removal of its worktree and local branch once its PR merged; both kept, with a note printed once, when that would lose work or the issue closed unmerged. |
| **waiting list** | `waiting.md` in the state: what waits for the owner (approvals, questions, escalations, a policy label to fix), newest first, each with the command that answers it; then what waits on the world. |
| **world commands** | `flaiwheel world …`: play the world on the local forge (merge, comment, resolve, CI, a push to the base). Refused on a github forge. |

## One word, two meanings

| Word | Means | Say |
|---|---|---|
| **run** | an agent session · `run:`, the verb of a check · a CI run on the forge | "run" alone is the agent session; a `run:` goal is a **check**; the forge's is a **CI run** |
| **copy** | the throwaway repository · the file `policy copy` writes | "copy" alone is the repository; the file is a **home policy** |
| **state** | the folder · a goal's state | "the state" is the folder; blocked, due, … are **goal states** |
| **policy** | the goal graph · the tool policy, one set of denies for every run | "policy" alone is the goal graph |
| **wait**, **waiting** | a goal (`wait-for:`) · the `waiting` entry, written for approvals and escalations too · `end waiting` · `limits.wait` · the `wait` move | a **wait** is the goal; the entry is "waiting for the owner" or "waiting on the world" |
| **description** | the key `description:`, text for people · the built-in goal `description`, which writes `pr.md` | "`description:`" for the key, "the `description` goal" for the goal |
| **kind** | a goal's kind · an entry's kind · a tracker's or forge's kind (`local`, `github`) | say whose |
| **evidence** | the `evidence` entry · anything that says a goal held or failed | "an `evidence` entry" for the entry |
| **version** | a fingerprint (above) · flaiwheel's package version | the package's is a **release** |
| **story** | the built-in policy · the branch prefix `story/` | never for an issue: "an issue `story` started", not "a story" |
| **check** | the command · the goal that runs it | the same word on purpose: the goal runs the command |

## Words not to use

Older names, from the prototype (`../flaiwheel-old`, `docs/prototype/`) or from the grammar before [goal-syntax.md](docs/wiki/decisions/goal-syntax.md). ADRs keep the words of their day; nothing else uses them.

| Don't write | Write |
|---|---|
| subject | issue |
| door, `door:`, door goal, crossing | action (`act:`), taking an action |
| gate, `approve:` | approval (`ask:`) |
| `observe:`, observe goal | wait (`wait-for:`) |
| `check:` | `run:` |
| `needs:` | `requires:` |
| `on:` | `redo-when:` |
| `rework:` (on a goal) | `if-fails:` |
| `commits: true`, `findings: true`, `files:` | `make: $code`, `make: $findings`, `make: <file names>` |
| `extends`, `without`, `pr-delivery` | a whole policy, from `policy copy` |
| `if:`, off, skipped | nothing: gone (goal-syntax S10) |
| `starts:`, `unlabelled`, precedence | the policy label |
| `flaiwheel ask` (an agent's) | `flaiwheel question` |
| action, for what `step` returns | move |
| role, planner, implementer | executor, and the goal's name |
| handoff | delivered file |
| ticket, task | issue |
| epic, slice, fan-out | nothing: not in v1 ([fanout.md](docs/wiki/explorations/fanout.md)) |
