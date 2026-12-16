# Known differences: 20-triage-then-story

No output line differs from GOLDENS.md scenario 20; nothing is tolerated.

## notes

The paper's `…  as story-happy from approve issue-1 spec-approved, every seq 8 higher and every run one higher (text
hashes one higher: triage's answer is H1)` is written out from GOLDENS 1's lines with those offsets; it ends with
story-happy's last `nothing to do` tick. The `$ issue: #1 labels flaiwheel, policy:story` block is the runner's step:
it sets the issue file's labels.

## facts

Asserted: before the swap no worktree, no PR and no `issue.closed`; the spec writer's `inputs/issue.md` (issue-1-r2)
quotes the triage answer as a comment by flaiwheel, under the data line; one `issue.started`, one `policy.swapped`,
one `issue.closed`; issue #1 has one comment and the labels `flaiwheel`, `policy:story`; one PR, merged, closing #1;
the runs `answer`, then story's `spec`, `code`, `review`, `description`; the PR's diff has only `ok.txt`;
`waiting.md` empty at the end.
