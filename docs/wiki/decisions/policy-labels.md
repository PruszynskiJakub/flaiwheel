# Policy labels: a label names the policy, and one issue can go through several policies (L1–L9)

Status: decided by the owner, 2026-12-16. A grammar change: taken into [GLOSSARY.md](../../../GLOSSARY.md) (**visible**, **policy label**, **swap**, **idle**, **finished**; new meanings of policy, done goal, pin, issue, limits, escalation, close, withdrawn), [GOLDENS.md](../../GOLDENS.md) (the shared setup, scenario 10, scenarios 20–23, the `(left the list)` line of scenarios 1 and 17), [POLICIES.md](../../POLICIES.md), the code and the tests. Readings the build took: [readings.md](readings.md). It overturns [rebuild-rulings.md](rebuild-rulings.md) R11, R16 in part, R18 for unassignment and R1's close; [goals-and-executors.md](goals-and-executors.md) T1's close on `comment`; and `starts:` in [goal-syntax.md](goal-syntax.md) S7, S10, S11 and S15. It closes [explorations/policy-selection.md](../explorations/policy-selection.md).

## Context

The owner wanted triage, then, on the same issue, the policy triage points to. Before this, a policy took an issue by `starts:` (labels and an assignee, the policy with more labels winning, two with as many refused as a tie), a done goal closed the issue, and a closed journal never started again (R16): a triaged issue that turned out to be a story had to be opened again as a new issue. Assigning an issue to the owner was the one act that handed it over (R11), and unassigning it withdrew it (R18).

So the policy an issue runs was guessed from its labels by a ranking a home had to know (a policy of its own needed three labels to stand beside `hotfix`), it was fixed for the issue's whole life, and the end of a policy was the end of the issue.

## Rulings

| # | Ruling | Why |
|---|---|---|
| **L1** visible, runs | The `flaiwheel` label makes an open issue **visible**: the tracker lists open issues with that label, not by assignee. A visible issue **runs** when it is also assigned to the owner and has exactly one **policy label**, `policy:<name>`. Both names are fixed. | One label says "flaiwheel may look at this"; a second says what to do with it. The assignee stays the owner's hand on the switch. |
| **L2** no `starts:` | `starts:` goes from the policy grammar. A file that still has it is refused: `<file>: starts: is gone; label the issue policy:<name>`. The label-count ranking, the tie refusal, `unlabelled` and policy-selection.md's open question go with it. There is no default policy: an unlabelled issue is no longer triaged. | The person names the policy; nothing is ranked or guessed, so there is no tie to refuse and no rule to learn. |
| **L3** swap | A **swap** is a person changing the policy label, at any time. A live run is stopped as at a close (R18), and the issue is re-pinned to the new policy's graph, as `policy migrate` does. All evidence, approvals and receipts carry over by goal name, so a policy whose done goal already holds finishes at once, and `status` says why. `policy check` warns when two policies use one goal name for a different verb or output. | Triage then story on one issue, with what is already true kept. The warning catches a name that would carry over evidence meaning something else. |
| **L4** finished | A done goal **finishes** the policy, not the issue. The issue stays open and **idle** until a swap or until it leaves the list. | Finishing triage is not the end of the work; the person decides what comes next. |
| **L5** idle | Unassigning the issue or removing its policy label makes it idle, and a live run stops. Closing the issue or removing `flaiwheel` closes it `withdrawn`. Two policy labels, or a name that is no policy, make it idle too, and these two go into `waiting.md`. `status` lists every visible issue with its state. Nothing escalates while an issue is idle. | Unassigning is a pause, not a withdrawal: the work so far is kept. A label mistake is the owner's to fix, so it waits for the owner. |
| **L6** counts start again | A swap, or a return from idle, resets the rework count and the wait clocks, as an approved escalation does. A swap also answers an open escalation, and the journal says so; a pause doesn't. | A person who swaps has looked at the issue and decided; a pause decides nothing. |
| **L7** only a person swaps | flaiwheel never writes labels. | One rule: the tracker's labels are the person's. |
| **L8** no upgrade path | Issues already running are out of scope. | Pre-1.0 (as S13); a home finishes or abandons its open issues first. |
| **L9** the local forge closes the issue | On the local forge, `world merge` closes the issue in its file when the PR body says `Closes #<n>.`, as GitHub does; the issue then leaves the list and closes `merged`. An issue that leaves the list closes with the done goal that holds as its reason, else `withdrawn`. | With L4 a merge no longer closes the issue by itself; leaving the list does, on both trackers alike. |

## What it overturns

- **R11** ([rebuild-rulings.md](rebuild-rulings.md)): "assignment is the one act" that hands an issue to flaiwheel. The `flaiwheel` label now makes it visible (L1); the assignee says whether it runs.
- **R16**, in part: "relabelling a triaged issue does nothing: open a new issue". A finished policy now leaves the issue open, so a swap continues it (L3, L4). A closed journal still stays closed, and flaiwheel still never relabels (L7).
- **R18**, for unassignment: an unassigned issue is idle (L5), not withdrawn. Closing the issue or removing `flaiwheel` still withdraws it.
- **R1**'s close and **T1**'s close on `comment` ([goals-and-executors.md](goals-and-executors.md)): a done goal holding on its own evidence finishes the policy (L4); the issue closes when it leaves the list, with that goal as its reason (L9).
- **S15**'s `starts:` lines, and `starts` in **S7**'s policy-level keys, **S10** and **S11** ([goal-syntax.md](goal-syntax.md)): no policy has `starts:` (L2).
- GLOSSARY's **starts** (gone: "the policy label") and **issue** ("one policy" becomes "one policy at a time").

## Wanted later

Not in v1 ([goal-policies.md](goal-policies.md), "Not in v1"):

- A policy choosing the next one itself (`act: $set-policy`, reading a file the AI wrote), or the AI proposing it and the owner confirming with an `ask: $owner`.
- `rerun`, an owner entry that marks one goal stale, so a finished policy runs it again.

