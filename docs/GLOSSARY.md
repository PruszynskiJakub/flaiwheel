# flaiwheel in plain words

Writing a policy: [POLICIES.md](POLICIES.md) lists the grammar, every `$` word and recipes.

One page to read before [SPEC.md](SPEC.md). SPEC §2 is the exact list of words; this page explains them. Where the two differ, SPEC wins.

## Ten core words

| Word | In one sentence |
|---|---|
| **issue** | A piece of work someone wrote down in the tracker, which flaiwheel picks up and carries to its end (`issue-1`). |
| **policy** | The checklist for a kind of work (`story`, `hotfix`, `triage`): which goals must become true. It ticks and unticks itself; the order follows from what each goal requires. |
| **goal** | One item of the checklist, such as "the tests pass" or "the PR is merged": who makes it true, what it requires, when it must be redone, and who fixes it when it fails. |
| **executor** | The AI that does a goal, a harness and a model (or a list to fall back through), named in the home's `repo.yaml`. |
| **worktree** | The issue's own checkout on its own branch, where the AI that writes the code commits. Removed with the branch once the issue closes with its PR merged, unless that would lose work. |
| **copy** | A throwaway repository an AI works in when its goal doesn't commit; nothing in it comes back except its delivered files. |
| **delivered file** | A file an AI hands back at the end of its goal (a spec, a review's findings, a PR body, a screenshot), which flaiwheel checks before accepting. |
| **journal** | The append-only record of everything that happened to one issue; every decision flaiwheel makes is read from it. |
| **home** | The repo you ran `flaiwheel init` in: it holds `.flaiwheel/`, and it is the repo stories change. |
| **state** | flaiwheel's own folder outside every repo, holding the journals, worktrees, copies and runs. |

## Five kinds of goal

Every goal is made true in exactly one of five ways, and its verb says which.

| Kind | Written | Who makes it true |
|---|---|---|
| **AI goal** | `make:` + `by:` | An AI does it, under the executor named by `by:`. `make:` says what it hands back: `$code` (commits), `$findings` (a review's list of problems) or file names (`spec.md`). |
| **check** | `run:` | flaiwheel runs a command from the home's `checks:` (the tests, say) on the code. |
| **action** | `act:` | flaiwheel does something outside: pushes, opens or readies a PR, comments on an issue. |
| **wait** | `wait-for:` | flaiwheel waits for the world: a PR merged, every review comment resolved, CI passed on the PR. |
| **approval** | `ask: $owner` | You approve, with `flaiwheel approve`. |

A goal also says what it **requires** (the goals that must hold first: `requires: [tests]`), when it must be **redone** (`redo-when:`: when the code changes, `$change`; when its files change, `$files`; when main moves, `$main`; when the branch gets a new commit, `$branch`; or when another goal is made again, by its name), who fixes it when it fails (`if-fails: code`), and, for people, what it means (`description:`). A `$` marks flaiwheel's own words, so `$code` is never mistaken for a file or goal called `code`.

## Other words in SPEC

| Word | Means, in the core words |
|---|---|
| **run** | One AI session for one goal, in the worktree or a copy (`issue-1-r2`). |
| **finding** | One item a review raised in its `findings.json` (`F1`, blocking or a note); open until a review resolves it. |
| **version** | The fingerprint of what a goal made. The code has three: its diff (`$change`), its tree (`$files`) and its head commit (`$branch`); main has its commit (`$main`); a text has its hash. `redo-when:` names the versions a goal is redone on. |
| **evidence** | A journal entry saying a goal held or failed, at which versions: "tests held at tree `t1`". |
| **stale** | Evidence made at versions that are no longer current ("the tree is `t2` now"): the goal must be done again. Which versions count is the goal's `redo-when:`. |
| **check** | A command from the home's `repo.yaml` `checks:`, and the goal that runs it (`run: tests`). |
| **setup** | The one command from the home's `repo.yaml` `setup:` (installing dependencies, say) that flaiwheel runs in a tree before anything else runs there: before every check and every run. |
| **action** | Something flaiwheel does outside, by an `act:` goal; written to the journal before and after, under a key. An action may also have an undo: `mark-ready` puts the PR back to draft when something `ready` requires stops holding: it went stale (say the base moved), is being made again (the tests running), or failed (the base no longer merges cleanly, the tests go red). Once all of it holds again, the PR is marked ready again. |
| **receipt** | What an action leaves to show it happened: the pushed commit, the PR, the comment. |
| **wait** | A goal the world makes true (`wait-for:`): flaiwheel watches for it, a PR merged, its comments resolved or its CI passed. |
| **approval** | A goal you make true (`ask: $owner`), with `flaiwheel approve` (or `reject`, with a note). |
| **rework** | The goal sent back when another fails: `if-fails: code` makes the AI that writes the code try again. A rejected approval sends back the goal that made what it approves. |
| **escalation** | flaiwheel stops and asks you whether to go on, after a limit or a stuck run. |
| **owner** | You: the one person who approves, answers questions and decides escalations (`$owner` in a policy). An AI's run asks you a question with `flaiwheel question`. |
| **skill** | A method an AI follows, named by a goal as a hint and loaded by its harness; it never changes where a run works or what it delivers. |
| **brief** | What a run is told when it starts: its goal, the files to read, the files to deliver and the rules. |
| **tick** | One pass of flaiwheel over every open issue: look at the world, decide, act, launch. |
| **withdrawn** | How an issue ends when it leaves the tracker's list before it is done: you closed it or unassigned yourself on GitHub, or deleted its file on the local tracker. A run still going is stopped; the PR and branch are left as they are. Putting the issue back on the list doesn't start it again: open a new one. |

## Tracker, forge and remote

Where issues come from and PRs go, named in the home's `repo.yaml`:

| Word | Means |
|---|---|
| **tracker** | Where issues live: the local one (a JSON file per issue in the home) or a GitHub repository. On GitHub flaiwheel sees only the open issues assigned to you. |
| **forge** | Where PRs live: the local one (in the state) or a GitHub repository. On GitHub a PR comment flaiwheel waits on is a review thread you resolve with the Resolve button; merging is always yours. |
| **remote** | The plain git remote the branches are pushed to (`origin`), whatever the forge. |

On GitHub flaiwheel works through the `gh` command, logged in as you; the `flaiwheel world` commands, which play the world in tests, are for the local forge only.

## A policy, line by line

Part of the built-in `story` (its `skills:` left out):

```yaml
policy: story
starts: { issue: { labels: [flaiwheel], assignee: $owner } }
goals:
  code:   { make: $code, by: coder, requires: [spec-approved], redo-when: spec-approved }
  tests:  { run: tests, requires: [code], if-fails: code }
  review: { make: $findings, by: reviewer, requires: [tests], redo-when: $change, if-fails: code }
  ready-approved: { ask: $owner, requires: [pr], redo-when: $change }
done: [merged]
limits: { rework: 2, time: 60m, wait: 3d }
```

Read `review` as: an AI (the `reviewer`) hands back findings, once the tests pass, and again whenever the code's change is different; if it fails, the code is sent back. `tests` writes no `redo-when:`, as a check is always redone when the code's files change. You approve last: `ready-approved` waits until the checks and AI goals on the same code hold.

## Customising

Every policy is one whole file. A home changes a built-in by copying it into `.flaiwheel/policies/` and editing the copy, which then replaces the built-in:

```sh
flaiwheel policy copy story          # writes .flaiwheel/policies/story.yaml
```

The copy's first line says which flaiwheel it came from. When a later flaiwheel changes the built-in, `flaiwheel policy check` says so and shows the difference; nothing changes in your copy unless you change it. To add an approval asked on every story, add a goal and put it in `ready`'s `requires`:

```yaml
  migration-approved: { ask: $owner, requires: [code], redo-when: $change, description: "the owner reads the story's database migrations, if any, before the PR is marked ready" }
  ready:              { act: $mark-ready, requires: [ready-approved, up-to-date, comments, migration-approved] }
```
