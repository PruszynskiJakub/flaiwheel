# The PR body: a `description` goal in pr-delivery

Status: decided 2026-12-06 by the owner ("Just add it [to the] default pr-delivery"). Built. [SPEC.md](../../SPEC.md) and [GOLDENS.md](../../GOLDENS.md) are amended to match. The detail and the readings the code took are in [NOTES.md](../../../NOTES.md), "Rulings (2026-12-06, the PR body)".

## Context

open-pr opened every PR with a body of two lines: `Closes #n.` and a line naming the subject. A reviewer got no picture of the change, no evidence and no word on merge risk. norn writes the body in a `describe` step: an agent runs the `norn-pr` skill and writes `pr.md`, and its PR step reads that file.

## Decision

| Call | Ruling |
|---|---|
| **P1** a goal, not a door option | `pr-delivery` gains `description: { by: writer/pr, on: code, needs: [review] }`, and `pr` is `on: description`. The body is a text product, like the spec, so no new grammar or kernel rule is needed. |
| **P2** who writes it | The writer, as the ref `writer/pr`, writes `pr.md` under the built-in skill `flaiwheel-pr`. It reads the code as a diff: a snapshot at the code's head plus `diff.patch`. |
| **P3** what the door does | open-pr's body is the text it is `on:`, then `---` and flaiwheel's footer (`Closes #n.`, the subject). It is set on every push, and the replay lookup compares it. The wall scans it. |
| **P4** when it is rewritten | Through staleness. A rework or conflict resolution changes the diff, so the body is rewritten and pushed again. A clean base merge or a migration keeps it. |
| **P5** people last | Approvals on code wait for it, since it is an agent goal on code. |

## Consequences

- Every story is one run and one tick longer. The goldens show it.
- A repo policy that redefines `pr` must keep `on: description` or drop the goal with `without: [description]`, or it is refused as dangling.
- The title is still the issue's title. A body the writer can't produce fails like any run: the crash, retry and time-limit rules apply.
