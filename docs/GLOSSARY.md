# flaiwheel in plain words

One page to read before [SPEC.md](SPEC.md). SPEC §2 is the exact list of words; this page explains them. Where the two differ, SPEC wins.

## Ten core words

| Word | In one sentence |
|---|---|
| **issue** | A piece of work someone wrote down in the tracker, which flaiwheel picks up and carries to its end (`issue-1`). |
| **policy** | The recipe for a kind of work (`story`, `hotfix`, `triage`): which goals must become true, and in what order. |
| **goal** | One thing that must be true for the work to be done, such as "the tests pass" or "the PR is merged". |
| **executor** | The AI that does a goal, a harness and a model (or a list to fall back through), named in the home's `repo.yaml`. |
| **worktree** | The issue's own checkout on its own branch, where the AI that writes the code commits. Removed with the branch once the issue closes with its PR merged, unless that would lose work. |
| **copy** | A throwaway repository an AI works in when its goal doesn't commit; nothing in it comes back except its delivered files. |
| **delivered file** | A file an AI hands back at the end of its goal (a spec, a review's findings, a PR body, a screenshot), which flaiwheel checks before accepting. |
| **journal** | The append-only record of everything that happened to one issue; every decision flaiwheel makes is read from it. |
| **home** | The repo you ran `flaiwheel init` in: it holds `.flaiwheel/`, and it is the repo stories change. |
| **state** | flaiwheel's own folder outside every repo, holding the journals, worktrees, copies and runs. |

## Five kinds of goal

Every goal is made true in exactly one of five ways, and the keyword says which.

| Written | Who makes it true |
|---|---|
| `by:` | An AI does it, under the executor named. It delivers `commits: true` (code), `findings: true` (a review's verdict) and/or `files: [...]`. |
| `check:` | flaiwheel runs a command from the home's `checks:` (the tests, say) on the code. |
| `door:` | flaiwheel does something outside: pushes, opens or readies a PR, comments on an issue. |
| `observe:` | flaiwheel waits for the world: a PR merged, every review comment resolved. |
| `approve:` | You approve, with `flaiwheel approve`. |

## Other words in SPEC

| Word | Means, in the core words |
|---|---|
| **run** | One AI session for one goal, in the worktree or a copy (`issue-1-r2`). |
| **finding** | One item a review raised in its `findings.json` (`F1`, blocking or a note); open until a review resolves it. |
| **version** | The fingerprint of what a goal made. The code has three: its diff, its tree and its head commit; a text has its hash. |
| **evidence** | A journal entry saying a goal held or failed, at which versions: "tests held at tree `t1`". |
| **stale** | Evidence made at versions that are no longer current ("the tree is `t2` now"): the goal must be done again. |
| **check** | A command from the home's `repo.yaml` `checks:`, which a `check:` goal runs. |
| **setup** | The one command from the home's `repo.yaml` `setup:` (installing dependencies, say) that flaiwheel runs in a tree before anything else runs there: before every check and every run. |
| **door** | Something flaiwheel does outside, by a `door:` goal; written to the journal before and after, under a key. A door may also have an undo: `mark-ready` puts the PR back to draft when something `ready` stands on stops holding: it went stale (say the base moved), is being made again (the tests running), or failed (the base no longer merges cleanly, the tests go red). Once all of it holds again, the PR is marked ready again. |
| **receipt** | What a door leaves to show it happened: the pushed commit, the PR, the comment. |
| **rework** | The goal sent back when another fails: `rework: code` makes the AI that writes the code try again. |
| **escalation** | flaiwheel stops and asks you whether to go on, after a limit or a stuck run. |
| **owner** | You: the one person who approves, answers questions and decides escalations. |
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

## Customising

A home changes a built-in policy by writing its own policy of the same name in `.flaiwheel/policies/`, which extends the built-in:

```yaml
# .flaiwheel/policies/story.yaml
policy: story
extends: story
limits: { rework: 1 }
```
