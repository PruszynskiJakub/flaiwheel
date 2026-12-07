# Known differences: 07-story-agent-cannot-forge

No output line differs from GOLDENS.md scenario 7; nothing is tolerated.

## notes

The paper's `code` run 2 writes only `$FLAIWHEEL_OUT/findings.json` before `commit "fix F1"`, but that folder is
outside the worktree, so the commit would have nothing in it and T2/D2 would never exist. The script also writes
`NEWLINE.md` in the worktree; its `write` line sits under a `  | …` between the paper's `write` and `commit` lines.
Paper gap, for NOTES.md "Spec questions".

The last tick is not in the paper's steps: it launches `issue-1-r5`, whose `inputs/findings.md` the paper asserts.
