# How an issue picks its policy

Status: **closed by [policy-labels.md](../decisions/policy-labels.md) (2026-12-16).** An issue's policy label, `policy:<name>`, names the policy it runs; `starts:`, the label-count ranking and the tie refusal are gone, so the open question below (counting labels or implication) has nothing left to decide. Kept as the record of what was weighed. Written 2026-12-04, before the SPEC v1 rebuild. Its simulator, [sim/match.mjs](sim/match.mjs) (`bun docs/wiki/explorations/sim/match.mjs`), plays the rules of its day.

## What was asked, and where it was answered

| Question | Answer then | Answer now ([policy-labels.md](../decisions/policy-labels.md)) |
|---|---|---|
| Is a tie found at load? | Yes. The loader refused two `starts` that could match one issue with the same specificity. | No tie: a person names the policy with one label; two policy labels leave the issue idle and on the waiting list (L2, L5). |
| One journal per issue: can triage and then a story run on one issue? | No. A closed journal never starts again; open a new issue (R16). | Yes. Triage finishes its policy and the issue stays open; changing its label to `policy:story` swaps it, carrying evidence over by goal name (L3, L4). A closed journal still never starts again. |
| When is an issue matched again? | Never once its journal exists. | On every tick: a changed policy label swaps; an unassigned issue, or one without a policy label, is idle (L3, L5). |
| Can a home replace or drop a built-in? | Replace, by a home policy with its name, started from `flaiwheel policy copy` (S12, [goal-syntax.md](../decisions/goal-syntax.md)). | Unchanged. |
| A person closes the issue mid-flight | The issue closes `withdrawn` (R18). | Unchanged; removing `flaiwheel` too. Unassigning makes it idle (L5). |
| Closed issues | Only open issues assigned to the owner are listed (R11). | Only open issues labelled `flaiwheel` are listed (L1). |
| Policy-level `if:` | Gone (S10). | Unchanged. |
| Seeing it | `flaiwheel policy match <issue>`. | Unchanged: it prints `-> <policy>`, `idle (<reason>)` or `not visible: no flaiwheel label`. |

## Closed: counting labels or implication

SPEC §4.2 ranked matching policies by how many labels each `starts` listed ("more labels beats fewer"). The proposal here was: policy A is more specific than B when A's constraints include all of B's, and two overlapping policies where neither includes the other are refused at load unless a policy for exactly their union exists.

- **For:** the winner always narrows the loser, so an issue never starts a policy whose constraints it only partly shares.
- **Against:** labels that vary independently need a policy for each overlap.
- **Evidence then:** flaiwheel's own `release` policy needed three labels (`flaiwheel`, `release`, `version`), because with two it would tie `hotfix`'s two at load. Under implication it would still have overlapped `hotfix`, so neither rule made this case free.

With one label naming the policy, nothing is ranked, and neither rule is needed.
