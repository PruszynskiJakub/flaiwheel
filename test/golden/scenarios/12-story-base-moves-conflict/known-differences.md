# Known differences: 12-story-base-moves-conflict

No output line differs from GOLDENS.md scenario 12; nothing is tolerated.

## notes

The builder's rework starts in the tick that plans it and the judge on the next (SPEC §12 step 4). The resolution's
tree is T1 again with a new diff D2 and a new head commit; the tests don't run again (their evidence at T1 is
current), the PR body's writer runs again (the new diff makes `description` stale), and `open-pr` crosses again
because its implied version is the head commit (R1), pushing the merge commit (`pushed T1 to PR #1`). The paper prints
issue-1-r5's real script output up to `commit "merge main"`; the rest of its output and all of issue-1-r6's and
issue-1-r7's are marked `  | …` (agent output the paper leaves out). The paper's status block is
`…`.

## facts

All asserted: three `waiting` entries (spec-approved, ready-approved at D1, ready-approved at D2), so `ready-approved`
is asked again; `waiting.md` names ready-approved at D2 and lacks D1; runs writer, builder, judge, writer/pr, builder, judge, writer/pr; one
PR, open; one `evidence tests` entry; the remote's `story/issue-1` is at the local head, a merge commit, which
contains the remote's `main` (C1) (`remote` fact). "The earlier wait at D1 is no longer in waiting.md" is asserted
with the raw patch ids, because the `waiting-md` fact isn't normalised. A patch id depends only on the diff's content,
so D1 (add `ok.txt` = `ok`) and D2 (`ko` → `ok`) are the same in every run.
