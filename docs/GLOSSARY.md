# flaiwheel in plain words

One page to read before [SPEC.md](SPEC.md). SPEC §2 is the exact list of words; this page explains them. Where the two differ, SPEC wins.

## Ten core words

| Word | In one sentence |
|---|---|
| **issue** | A piece of work someone wrote down in the tracker, which flaiwheel picks up and carries to its end. |
| **policy** | The recipe for a kind of work (`story`, `hotfix`, `triage`): which goals must become true, and in what order. |
| **goal** | One thing that must be true for the work to be done, such as "the tests pass" or "the PR is merged". |
| **executor** | The AI that does a goal, a harness and a model (or a list to fall back through), named in the home's `repo.yaml`. |
| **worktree** | The issue's own checkout on its own branch, where the AI that writes the code commits. |
| **copy** | A throwaway repository an AI works in when its goal doesn't commit; nothing in it comes back except its delivered files. |
| **delivered file** | A file an AI hands back at the end of its goal (a spec, a review's findings, a PR body, a comment), which flaiwheel checks before accepting. |
| **journal** | The append-only record of everything that happened to one issue; every decision flaiwheel makes is read from it. |
| **home** | The repo you ran `flaiwheel init` in: it holds `.flaiwheel/`, and it is the repo stories change. |
| **state** | flaiwheel's own folder outside every repo, holding the journals, worktrees, copies and runs. |

## Five kinds of goal

Every goal is made true in exactly one of five ways.

| Written | Who makes it true |
|---|---|
| `by:` | An AI does it, under the executor named, and commits or delivers files. |
| `run:` | flaiwheel runs a command from the home's checks (the tests, say) on the code. |
| `door:` | flaiwheel does something outside: pushes, opens or readies a PR, comments on an issue. |
| `observe:` | flaiwheel waits for the world: a PR merged, every review comment resolved. |
| `approve:` | You approve, with `flaiwheel approve`. |

## Other words in SPEC

| Word | Means, in the core words |
|---|---|
| **repo** | The home, or a client repo cloned inside it and declared in `repo.yaml`; a client repo is only read in v1. |
| **subject** | An issue as flaiwheel carries it: its goals and its journal (`issue-1`). |
| **producer** | Which of the five kinds makes a goal true. |
| **run** | One AI session for one goal, in the worktree or a copy (`issue-1-r2`). |
| **reader** | The part of flaiwheel that checks a delivered file and turns it into journal entries (`text`, `findings`). |
| **product** | What a goal made: the code on the worktree's branch, a delivered file's hash, a decision, a receipt, an observed value. |
| **version** | The id of a product at one moment; evidence names the versions it was made at. |
| **view** | How a goal reads another goal's product: the code as a diff, as a tree or as its head commit; a text as its hash. |
| **evidence** | A journal entry saying a goal held or failed, at which versions. |
| **stale** | Evidence made at versions that are no longer current: the goal must be done again. |
| **check** | The command a `run:` goal runs, from the home's `repo.yaml`. |
| **door** | Something flaiwheel does outside, by a `door:` goal; written to the journal before and after, under a key, with a receipt. |
| **observation** | A value flaiwheel reads from the world (the tracker, the forge, git) and writes to the journal when it changes. |
| **wall** | The list of words a PR to a private repo must not contain; the `open-pr` door refuses on a hit. |
| **rework** | The goal sent back when another fails: `rework: code` makes the AI that writes the code try again. |
| **escalation** | flaiwheel stops and asks you whether to go on, after a limit or a stuck run. |
| **owner** | You: the one person who approves, answers questions and decides escalations. |
| **overlay** | A team's addition to every policy for a risky area (an extra approval for migrations, say). |
| **skill** | A method an AI follows, named by a goal as a hint and loaded by its harness; it never changes where a run works or what it delivers. |
| **brief** | What a run is told when it starts: its goal, the files to read, the files to deliver and the rules. |
| **handoff** | A run's notes for the next run of the same goal; not a delivered file. |
| **tick** | One pass of flaiwheel over every open issue: observe, decide, act, launch. |
| **kernel** | The pure part of flaiwheel that reads a journal and a policy and decides what happens next; it does no IO. |
