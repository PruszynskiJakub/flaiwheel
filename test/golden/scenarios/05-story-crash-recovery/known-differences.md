# Known differences: 05-story-crash-recovery

No output line differs from GOLDENS.md scenario 5; nothing is tolerated.

## notes

The faulted tick prints the lines it appended before the kill (issue-1:24 to issue-1:26: the PR body's writer, whose
evidence makes `pr` due), with the agent's output marked `  | …` as the paper leaves it out; `door.requested` at
issue-1:27 is only in the journal block (amended paper, NOTES.md Rulings R4).

The paper's `…  comments, up-to-date, waiting ready-approved · diff D1` after the replayed line is written out as the
four lines it names, as story-happy (GOLDENS 1, issue-1:26 to issue-1:29) prints them, with `issue-1:…` for their
seqs (the paper doesn't number them). A gap there would also swallow the program's replayed line, leaving it
unchecked.

## facts

"Exactly one forge PR" is the `prs` fact. "The crash did not count as rework (rework 0 of 2 in status)": the paper's
steps have no `status`, so a `status issue-1` step was added after the paper's last step; its block is written as
`…rework 0 of 2` then `…`. Not a difference.
