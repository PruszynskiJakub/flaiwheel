# flaiwheel in plain words

The words of [SPEC.md](SPEC.md) §2, explained. §2 is exact; where the two differ, SPEC wins. Writing a policy: [POLICIES.md](POLICIES.md).

## Where things live

| Word | In one sentence |
|---|---|
| **home** | The repo you ran `flaiwheel init` in: it holds `.flaiwheel/`, and it is the repo stories change. |
| **state** | flaiwheel's own folder outside every repo, holding the journals, worktrees, copies and runs. |
| **issue** | A piece of work written down in the tracker, which flaiwheel picks up and carries through a policy to its end (`issue-1`). |
| **journal** | The append-only record of everything that happened to one issue; every decision flaiwheel makes is read from it. |
| **owner** | You: the one person who approves, answers an AI's questions (`flaiwheel answer`) and decides escalations (`$owner` in a policy). |
| **tracker** | Where issues come from: a folder of JSON files in the home, or a GitHub repository. |
| **forge** | Where PRs go: flaiwheel's state (local), or a GitHub repository. |
| **remote** | The plain git remote the issue's branch is pushed to (`origin`). |

Which tracker and forge, local or GitHub, is set in `repo.yaml` (SPEC §3).

## Policies and goals

| Word | In one sentence |
|---|---|
| **policy** | The checklist for a kind of work (`story`, `hotfix`, `triage`): the goals that must become true. The order follows from what each goal requires. |
| **goal** | One item of the checklist ("the tests pass", "the PR is merged"). Its verb says who makes it true; it also says what it `requires:`, when it is redone (`redo-when:`), and which goal fixes it when it fails (`if-fails:`). |

Every goal is one of five kinds, and its verb says which:

| Kind | Written | Who makes it true |
|---|---|---|
| **AI goal** | `make:` + `by:` | An AI run, under the executor `by:` names. `make:` says what it hands back: `$code` (commits), `$findings` (a review's list of problems) or file names (`spec.md`). |
| **check** | `run:` | flaiwheel runs a command from `repo.yaml` `checks:` (the tests, say) on the committed code. "Check" is both the command and the goal. |
| **action** | `act:` | flaiwheel does something outside: pushes, opens or readies a PR, comments on an issue. Journaled before and after under a key, so it is never done twice. An action may have an undo: `mark-ready` puts the PR back to draft when something under it stops holding, and marks it ready again once all holds. |
| **wait** | `wait-for:` | The world: a PR merged, its review comments resolved, its CI passed. |
| **approval** | `ask: $owner` | You, with `flaiwheel approve` (or `reject`, with a note). |

A `$` marks flaiwheel's own words, so `$code` is never mistaken for a file or goal called `code`.
## AI work

| Word | In one sentence |
|---|---|
| **executor** | Who does an AI goal: a harness and a model, or a list of executors to fall back through, named in `repo.yaml`. |
| **run** | One AI session for one goal (`issue-1-r2`). |
| **worktree** | The issue's own checkout on branch `story/<issue>`, where a `make: $code` run commits. Removed once the issue closes with its PR merged, unless that would lose work. |
| **copy** | A throwaway repository a run works in when its goal doesn't make `$code`; nothing comes back from it but its delivered files. |
| **delivered file** | A file a run hands back (a spec, `findings.json`, a PR body, a screenshot), checked by flaiwheel before it accepts the run's end. |
| **finding** | One item a review raised (`F1`, blocking or a note); open until a review resolves it. |
| **skill** | A method an AI follows, named by a goal as a hint and loaded by its harness; it never changes where a run works or what it delivers. |
| **brief** | What a run is told when it starts: its goal, the files to read, the files to deliver and the rules. |
| **setup** | The one command from `repo.yaml` `setup:` (installing dependencies, say) that flaiwheel runs in a tree before every check and every run there. |

## Keeping goals true

| Word | In one sentence |
|---|---|
| **version** | The fingerprint of what a goal made. The code has three: its diff (`$change`), its tree (`$files`) and its head commit (`$branch`); the base has its commit (`$main`); a text has its hash; an approval its decision; an action its receipt. |
| **evidence** | A journal entry saying a goal held or failed, at which versions: "tests held at tree `t1`". |
| **stale** | Evidence whose versions are no longer current ("the tree is `t2` now"), so the goal is done again. Which versions count is the goal's `redo-when:`. |
| **receipt** | What an action leaves to show it happened: the pushed commit, the PR, the comment. |
| **rework** | The goal sent back when another fails: `if-fails: code` makes the AI that writes the code try again. A rejected approval sends back the goal that made what it approves. |
| **escalation** | flaiwheel stops and asks you whether to go on, after a limit or a stuck run. |
| **tick** | One pass of flaiwheel over every open issue: look at the world, decide, act, launch runs. |
| **withdrawn** | How an issue ends when it leaves the tracker's list before it is done: closed or unassigned from you on GitHub, its file deleted on the local tracker. A live run is stopped; the PR and branch are left as they are. The issue never starts again: open a new one. |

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

Read `review` as: an AI (the `reviewer`) hands back findings once the tests pass, and again whenever the code's change differs; if it fails, the code is sent back. `tests` writes no `redo-when:`: a check is always redone when the code's files change. You approve last: `ready-approved` waits until the checks and AI goals on the same code hold.
