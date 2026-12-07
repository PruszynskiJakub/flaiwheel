# The PR body: a `description` goal in pr-delivery

Status: decided by the owner ("Just add it [to the] default pr-delivery"). Where main is behind [SPEC.md](../../SPEC.md): [NOTES.md](../../../NOTES.md), "Code behind SPEC".

## Context

A PR body of two lines, `Closes #n.` and a line naming the issue, gives a reviewer no picture of the change, no evidence and no word on merge risk. norn writes the body in a `describe` step: an agent runs the `norn-pr` skill and writes `pr.md`, and its PR step reads that file.

## Decision

| Call | Ruling |
|---|---|
| **P1** a goal, not a door option | `pr-delivery` has `description: { by: writer, files: [pr.md], on: code, needs: [review] }`, and `pr` is `on: description`. The body is a delivered file like the spec, so no new grammar. |
| **P2** who writes it | The `writer` executor, in a copy at the code's head ([goals-and-executors.md](goals-and-executors.md) Q4), with a `diff.patch` input, hinted the built-in skill `flaiwheel-pr` (Summary with the smallest picture, Evidence per requirement, Merge danger; no title, issue link or `Closes` line). |
| **P3** what the door does | open-pr's body is the file of the goal it is `on:`, then `---` and flaiwheel's footer (`Closes #n.`, a line naming the issue). Set on every push; the replay lookup compares it. |
| **P4** when it is rewritten | When it goes stale. A rework or conflict resolution changes the diff, so the body is rewritten and pushed again. A clean base merge or a migration keeps it. |
| **P5** people last | Approvals on code wait for it, since it is an AI goal on code. |

## Consequences

- Every story is one run and one tick longer. The goldens show it.
- A home policy that redefines `pr` must keep `on: description` or drop the goal with `without: [description]`, or it is refused as dangling.
- The title is the issue's title. A body the run can't produce fails like any run; the crash, retry and time-limit rules apply.
