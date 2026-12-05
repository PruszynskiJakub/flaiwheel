# Goal policies: the rulings for v1

Status: decided 2026-12-04, in a grilling session on [goal-policies.md](../explorations/goal-policies.md). Built in this repo against [docs/SPEC.md](../../SPEC.md). The later rulings on runs (skills, briefs, handoffs, hooks) are in [runs-skills-briefs.md](runs-skills-briefs.md).

That exploration is the design. This ADR records its calls and how it fits the decided docs. Where the two differ, this ADR wins.

## Conflicts with decided docs

1. **Limits.** [limits-rework-and-time-only.md](limits-rework-and-time-only.md) is amended: there are three limits, rework, time and wait. A wait past its limit opens the escalation gate, like the other two. There is still no cost or token limit; that ADR's reasons hold. This also settles call O: no.
2. **The rule for growing the schema stays,** for the grammar: a grammar word gets in only when one of flaiwheel's own policies needs it. `extends`/`without` (the `pr-delivery` base shared by story, hotfix, epic, slice, learn-distill), `if:` (learn, simplify), `on:`/`needs:`/`rework:` and the crew (read-only judge, harness per role, presence) pass it. **Team overlays are the one named exception:** without them, kind of work × area of risk means N×M copied policies. Vocabulary modules (doors, observations, predicates, triggers) need only that some policy uses them, under a lighter review. norn's needs stay test cases, never requirements.
3. **"An ordered goal list beside the doors" stays rejected.** `goals:` replaces `deliver:` instead of sitting beside it, and a door's conditions are its goal's `needs:`, so nothing is stated twice.
4. **The prototype contracts are frozen.** `docs/prototype/SPEC.md` and `FANOUT.md` stay the record of the prototype. The prototype code is not migrated. The next build gets a v1 spec, [docs/SPEC.md](../../SPEC.md): the goal model, plus every rule in SPEC, FANOUT and NOTES marked keep, drop or changed (its Appendix A). The golden scenarios carry over by intent, rewritten in v1's names and written out on paper before any code: [docs/GOLDENS.md](../../GOLDENS.md).

## Calls

| Call | Ruling |
|---|---|
| **A** `on:` and `needs:` | `on: x` also means waiting for x. Writing both `on: x` and `needs: [x]` is a `policy check` warning, not a load error. |
| **B** views of `on:` | The producer sets the view: checks and `update-branch` vouch for the tree; a judge and an approval for the diff. `on: code.tree` stays reserved. Evidence always records both the diff id and the tree id. |
| **C** invariants of open effects | Ordinary goals (`up-to-date: { door: update-branch, on: base, needs: [pr] }`). No new concept; a case they can't express needs a new ADR. |
| **E** an overlay hooks into a missing goal | The overlay is skipped whole for that policy, and `explain` names the missing hook. A dangling goal after flattening fails the load. An overlay that applies to no policy at all is a `policy check` warning. |
| **F** `extends` | A child's goal entry replaces the parent's whole. Merging is for overlays only. |
| **J** `run:` | Names a check from the repo's `checks`, never a literal command. |
| **K** pinning | `subject.started` carries the whole flattened graph, not only its hash, so a journal can be read and replayed on its own. The crew is not pinned; evidence provenance records who did each run. `flaiwheel policy migrate <subject>` is an owner entry carrying the new graph: all evidence is kept, goal states are derived again, doors already crossed stay crossed. |
| **L** off goals | An off goal counts as holding for `needs:` and never for `done:`. `if:` is evaluated on every tick, so a goal can turn on or off mid-subject. A run whose goal turns off finishes; its evidence is recorded and blocks nothing. |
| **M** people last | Derived by the kernel: an `approve` goal is due only once every check and agent goal `on:` the same target holds. Observations and doors don't delay it. `explain` shows the rule on each approval. |
| **O** cost limit | No (conflict 1). |

## Fan-out is not in v1

Epics and slices are postponed (2026-12-04). v1 ships `story`, `hotfix` and `triage` on the `pr-delivery` base. The fan-out owner decisions in [configurable-policies.md](../explorations/configurable-policies.md) still stand for when it comes back; porting `FANOUT.md` §6 to modules is the first job then.

## Not decided, not in v1

These are left open on purpose. v1 code must not decide them by accident; each needs its own ruling first.

- **D** Can a door refuse evidence that is only attested?
- **G** Does an independent judge need a different harness, or only a different model family? v1 checks model family.
- **H** One crew per team, or per repo with a team default? v1 has one per repo.
- **I** Simplification issues to triage, or straight to story?
- **N** Can a policy mark a goal unwaivable?
- **P** Repo observations by webhook, or only polled commands? v1 polls.

## Next

1. ~~Write the v1 spec with the keep/drop/changed list~~: [docs/SPEC.md](../../SPEC.md). It adds four rules the exploration didn't state (its Appendix B).
2. ~~Write the golden transcripts on paper~~: [docs/GOLDENS.md](../../GOLDENS.md), 17 scenarios.
3. ~~Read both; then start the clean repo from them~~: this repo (flaiwheel-experiment), 2026-12-04.
