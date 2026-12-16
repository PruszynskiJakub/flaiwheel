# Goal policies: the rulings for v1

Status: decided by the owner; partly superseded by [goal-syntax.md](goal-syntax.md) (A, F, L, X; the wording of B, C, M, W). The design is [SPEC.md](../../SPEC.md); where main is behind it: [NOTES.md](../../../NOTES.md), "Code behind SPEC". Who makes an AI goal, what it delivers and where it runs: [goals-and-executors.md](goals-and-executors.md). Runs, skills and briefs: [runs-skills-briefs.md](runs-skills-briefs.md).

## The model in one paragraph

Superseded in its words by [goal-syntax.md](goal-syntax.md): goals now have one verb each (`make:`, `run:`, `act:`, `wait-for:`, `ask:`), `requires:` and `redo-when:` replace `needs:` and `on:`, and there is no `extends`, `without` or `if`. As first written:

A policy is a graph of named **goals**. Each goal is one of five keywords: an AI goal (`by: <executor>`, delivering `commits: true`, `findings: true` or `files: [list]`), a check goal (`check:`), a door goal (`door:`), an observe goal (`observe:`) or an approve goal (`approve:`). A goal says what it vouches for (`on:`), what it comes after (`needs:`) and which goal reworks it when it fails (`rework:`). Evidence is bound to versions (diff, tree, head commit, hash), so nothing is ever unchecked: a goal holds while its evidence matches the current versions and everything it needs holds. A door is the only place flaiwheel acts on the world. `extends` and `without` are flattened at load into one graph, pinned when an issue starts. The grammar is closed; the vocabulary (`starts` (gone: [policy-labels.md](policy-labels.md) L2), `if` conditions, checks, doors, `observe` entries) is one module per entry.

## Rulings

| Call | Ruling |
|---|---|
| **G1** growing the grammar | A grammar word gets in only when one of flaiwheel's own policies needs it. A vocabulary entry needs only that some policy uses it. norn's needs are test cases, never requirements. |
| **G2** goals, not a list beside the doors | A policy is `goals:`; an action's conditions are its goal's `requires:` (was a door's `needs:`; goal-syntax.md S4). An ordered goal list beside the doors is rejected. |
| **G3** the record | `docs/prototype/` is the frozen record of the first build; v1 is [SPEC.md](../../SPEC.md) and [GOLDENS.md](../../GOLDENS.md). |
| **A** `on:` and `needs:` | Superseded by goal-syntax.md S4 and S8: `requires:` is the only order, `redo-when:` only says when a goal stops counting, and a `redo-when:` target must be required. Was: `on: x` also means waiting for x. Writing both is a `policy check` warning, not a load error. |
| **B** versions | Restated by goal-syntax.md S5 and S6 (`redo-when:` targets and each verb's rule); the substance stands. Was: A goal is recorded at one version of each goal it is `on:`: check goals and `update-branch` at the code's tree; AI goals, approvals and `description` at its diff; `open-pr` at the head commit it pushed, so a conflict resolution whose tree equals an earlier tree is still pushed. Evidence records both the diff id (`git patch-id --stable`) and the tree id. |
| **C** invariants of open effects | Ordinary goals: `up-to-date: { act: update-branch, requires: [pr] }` (wording: goal-syntax.md S1; its `redo-when:` defaults to `[$main, $files]`, S6). No new concept. |
| **F** `extends` | Superseded by goal-syntax.md S11: there is no `extends`; every policy is one flat file. Was: A child's goal entry replaces the parent's whole, in the parent's position; child `limits` keys replace the parent's. No merging. |
| **X** customising a built-in | Superseded by goal-syntax.md S12: a home copies a built-in with `flaiwheel policy copy` and edits the copy, which replaces the built-in whole. Was: A home policy in `.flaiwheel/policies/` with a built-in's name replaces it; inside it, `extends: <that name>` means the built-in. So `.flaiwheel/policies/story.yaml` with `policy: story`, `extends: story` and one change is the built-in with that change. |
| **J** `check:` | Now `run:` (goal-syntax.md S1). Names a check from `repo.yaml` `checks:`, never a literal command. "run" means only an AI session. |
| **K** pinning | `issue.started` carries the whole flattened graph (a swap pins the new policy's graph, [policy-labels.md](policy-labels.md) L3). Executors are not pinned; `run.started` records which executor ran. `flaiwheel policy migrate <issue>` is an owner entry: evidence kept, states derived again, actions taken stay taken (pinned graphs now carry each goal's effective `redo-when:`, goal-syntax.md S6). |
| **L** off goals | Superseded by goal-syntax.md S10: there is no `if:` and no off state. Was: An off goal counts as holding for `needs:`, never for `done:`. `if:` is evaluated every tick. A run whose goal turns off finishes; its evidence blocks nothing. |
| **M** people last | An approval is due only once every check and AI goal that shares a `redo-when:` target with it holds (`$change` and `$files` both count as the code; wording: goal-syntax.md S9). Waits and actions don't delay it. |
| **W** forbidden words | `open-pr` takes `with: { forbid: [terms] }`. A term found fails the action (wording: goal-syntax.md S14) with `forbidden word "<term>" in <file>`. |

Limits (rework, time, wait; no cost limit): [limits-rework-and-time-only.md](limits-rework-and-time-only.md).

## Not in v1

Left out on purpose; v1 code must not decide them by accident.

- **D** Can an action refuse evidence an AI run vouched for, as opposed to evidence flaiwheel computed?
- **I** Simplification issues: to triage, or straight to story?
- **N** Can a policy mark a goal unwaivable?
- **P** waits (`wait-for:` entries; were `observe` entries) defined in `repo.yaml` as a command, like a check. (Webhook or polled: polled, for CI at least, [ci-wait.md](ci-wait.md) C3.)
- A policy choosing the next one itself (`act: $set-policy`, reading a file the AI wrote), or the AI proposing it and the owner confirming with an `ask: $owner` ([policy-labels.md](policy-labels.md)). Until then only a person swaps.
- Owner entries `rerun` and `waive`: the owner makes a goal stale, or decides it holds at the current versions (a decision, not an AI run's word; lapses when the versions change).
- Parallel goals within an issue. Goals that don't commit run in throwaway copies, so two could run at once; not promised until built.
- Presence: a person sitting beside a run (`flaiwheel attend <issue>`, a thin path in the owner's own terminal, takeover at escalation). Background priority for always-on policies. Sending `waiting.md` to sinks.
- Named approvers: a `people` block mapping names to forge identities.
- Triage as a conversation: answering again when people reply on the issue. v1's `triage` answers a new issue once.
- Fan-out: epics and slices. Built as an experiment on the code before the SPEC v1 rebuild and left out of it; open rulings in [explorations/fanout.md](../explorations/fanout.md).
- Always-on policies (learning, simplification): [explorations/always-on-policies.md](../explorations/always-on-policies.md).
- Overlays and `team.yaml`. A home changes a built-in by copying it (goal-syntax.md S12).
- Handoff: `flaiwheel handoff` and a notes file the next run is seeded from. The next run gets `history.md` (each earlier run's end and `end --note`) and `rework.md`.
- News: `flaiwheel news` and a `news:` line on agent replies.
- Folder entries in `files:` (a variable number of files, such as `screenshots/`).
- Stories that use or change other repos (client repos inside the home), with what comes with them: the forbid list's automatic terms, `visibility` (open or private) and a private repo's PR body.
- Goals or policies that apply only under a condition (`if:`), and policies built from others (`extends`, `without`): [goal-syntax.md](goal-syntax.md).
- flaiwheel merging a PR on GitHub, or reading its conversation comments ([rebuild-rulings.md](rebuild-rulings.md) R12).
- GitLab tracker and forge adapters (GitHub came into v1 by R10–R12, [rebuild-rulings.md](rebuild-rulings.md)).
