# The PR body: a `description` goal in pr-delivery

Status: decided 2026-12-06 by the owner ("Just add it [to the] default pr-delivery"). Built on main in the capability model (as `by: writer/pr`); the shape below follows [goals-not-capabilities.md](goals-not-capabilities.md) and is not built.

## Context

open-pr opened every PR with a body of two lines: `Closes #n.` and a line naming the subject. A reviewer got no picture of the change, no evidence and no word on merge risk. norn writes the body in a `describe` step: an agent runs the `norn-pr` skill and writes `pr.md`, and its PR step reads that file.

## Decision

| Call | Ruling |
|---|---|
| **P1** a goal, not a door option | `pr-delivery` gains `description: { by: writer, files: [pr.md], on: code, needs: [review] }`, and `pr` is `on: description`. The body is a text file like the spec, so no new grammar or kernel rule. |
| **P2** who writes it | The `writer` executor, in a copy at the code's head (Q4), with a `diff.patch` input, hinted the built-in skill `flaiwheel-pr` (Summary with the smallest picture, Evidence per requirement, Merge danger; no title, issue link or `Closes` line). *The `writer/pr` ref is superseded by Q6 and Q8:* `by:` names an executor, and `pr.md` is a delivered file read by `text`. |
| **P3** what the door does | open-pr's body is the text it is `on:`, then `---` and flaiwheel's footer (`Closes #n.`, the subject). Set on every push; the replay lookup compares it. The wall scans it. A `private` repo's body has no footer ([home-repo.md](home-repo.md) H15). |
| **P4** when it is rewritten | Through staleness. A rework or conflict resolution changes the diff, so the body is rewritten and pushed again. A clean base merge or a migration keeps it. |
| **P5** people last | Approvals on code wait for it, since it is an agent goal on code. |

## Consequences

- Every story is one run and one tick longer. The goldens show it.
- A repo policy that redefines `pr` must keep `on: description` or drop the goal with `without: [description]`, or it is refused as dangling.
- The title is still the issue's title. A body the run can't produce fails like any run: the crash, retry and time-limit rules apply.
