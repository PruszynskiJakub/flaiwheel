# Goal policies: the rulings for v1

Status: decided 2026-12-04, in a grilling on the goal-policies exploration (in git history; its design is now [SPEC.md](../../SPEC.md)). Built. Who produces a goal and how it runs was redecided on 2026-12-07 in [goals-not-capabilities.md](goals-not-capabilities.md); where the two differ, that ADR wins. Runs, skills and briefs: [runs-skills-briefs.md](runs-skills-briefs.md).

## The model in one paragraph

A policy is a graph of named **goals**, each with exactly one producer: an agent goal (`by: <executor>`, delivering `commits: true` and/or `files:`), a check (`run`), a person (`approve`), a door (`door`) or the world (`observe`). A goal says what it vouches for (`on:`), what it comes after (`needs:`) and which goal reworks it when it fails (`rework:`). Evidence is bound to versions (diff, tree, base, hash), so nothing is ever unchecked: a goal holds while its evidence matches the current versions and everything it needs holds. A door is the only place flaiwheel acts on the world. `extends`, `without` and team overlays are flattened at load into one graph, pinned when a subject starts. The grammar is closed; the vocabulary (triggers, readers, checks, doors, observations, predicates) is one module per entry.

## Conflicts with decided docs

1. **Limits.** [limits-rework-and-time-only.md](limits-rework-and-time-only.md) is amended: three limits, rework, time and wait. No cost or token limit (call O).
2. **The rule for growing the schema stays,** for the grammar: a grammar word gets in only when one of flaiwheel's own policies needs it. **Team overlays are the one named exception:** without them, kind of work × area of risk means N×M copied policies. Vocabulary modules need only that some policy uses them. norn's needs stay test cases, never requirements.
3. **"An ordered goal list beside the doors" stays rejected.** `goals:` replaces `deliver:`, and a door's conditions are its goal's `needs:`.
4. **The prototype contracts are frozen.** `docs/prototype/` is the record; v1 is [SPEC.md](../../SPEC.md) (Appendix A maps every prototype rule) and [GOLDENS.md](../../GOLDENS.md).

## Calls

| Call | Ruling |
|---|---|
| **A** `on:` and `needs:` | `on: x` also means waiting for x. Writing both is a `policy check` warning, not a load error. |
| **B** views of `on:` | The consumer sets the view: checks and `update-branch` read code as the tree; reading agent goals and approvals as the diff. `on: code.tree` stays reserved. Evidence records both the diff id and the tree id. |
| **C** invariants of open effects | Ordinary goals (`up-to-date: { door: update-branch, on: base, needs: [pr] }`). No new concept. |
| **E** an overlay hooks into a missing goal | The overlay is skipped whole for that policy, and `explain` names the missing hook. A dangling goal after flattening fails the load. An overlay that applies to no policy is a warning. |
| **F** `extends` | A child's goal entry replaces the parent's whole. Merging is for overlays only. |
| **J** `run:` | Names a check from the repo's `checks`, never a literal command. |
| **K** pinning | `subject.started` carries the whole flattened graph. Executors are not pinned; `run.started` records which executor ran. `flaiwheel policy migrate <subject>` is an owner entry: evidence kept, states derived again, crossed doors stay crossed. |
| **L** off goals | An off goal counts as holding for `needs:`, never for `done:`. `if:` is evaluated every tick. A run whose goal turns off finishes; its evidence blocks nothing. |
| **M** people last | An `approve` goal is due only once every check and agent goal `on:` the same target holds. Observations and doors don't delay it. |
| **O** cost limit | No. |

## Fan-out

Epics and slices were postponed from v1 on 2026-12-04, then built as an experiment and merged to main (d424928) with zero kernel branches. They stay outside the v1 contract until rulings F2–F6: [explorations/fanout.md](../explorations/fanout.md). F1 (may a skill change what its capability does) is answered by Q8: `slices.json` is a delivered file read by the `slices` reader.

## Open, not in v1

Left open on purpose; v1 code must not decide them by accident.

- **D** Can a door refuse evidence that is only attested?
- **I** Simplification issues to triage, or straight to story?
- **N** Can a policy mark a goal unwaivable?
- **P** Repo observations (a command in repo config, like a check) by webhook, or only polled? Repo observations themselves are not in v1.
- **Owner entries `rerun` and `waive`:** the owner makes a goal stale, or decides it holds at the current versions (a decision, not an attestation; lapses when the versions change).
- **Parallel goals within a subject.** Read goals run in throwaway copies now (Q4), so two could run at once; not promised until built.
- **Presence, background, notify.** Formerly crew fields: whether a person sits beside a run (`flaiwheel attend <subject>`, a thin path in the owner's own terminal, no multiplexer, takeover at escalation), background priority for always-on policies, and sending `waiting.md` to sinks. With the crew gone, where they live (an executor property?) is open.
- **Triage as a conversation on issue comments.** v1's `triage` answers a new issue once (`answer` writes `comment.md`, the `comment` door posts it; goals-not-capabilities, round 2). Answering again when people reply needs a wake on new comments and a subject that stays open; not decided.
- **Named approvers** (a `people` block mapping names to forge identities), `inherit` in team files, OR inside one `if:` (`any:`, reserved; overlays give OR today).
- **Superseded:** G (independent review by model family or harness) by Q10, no `apart`; H (one crew per team or per repo) by Q6 and [home-repo.md](home-repo.md) H18, executors per home.
