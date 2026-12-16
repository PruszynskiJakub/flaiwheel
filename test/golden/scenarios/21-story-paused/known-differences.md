# Known differences: 21-story-paused

No output line differs from GOLDENS.md scenario 21; nothing is tolerated.

## notes

`…  as story-happy's first tick` is written out from GOLDENS 1's first tick, whose last line is the paper's
issue-1:8. The paper's `$ flaiwheel tick       (4 days later)` and `(2 days later)` are written `$ flaiwheel tick`: the
`advance` steps before them move the clock. The `$ issue: #1 assignee …` blocks are the runner's steps: they set the
issue file's assignee.

## facts

Asserted: `waiting.md` lists `spec-approved` before the pause, not while the issue is idle (after issue-1:9 and after
the 4-day tick), and again after issue-1:10; no `escalated` entry after the 4-day tick, after the 2-day tick (the
return restarted the 3-day wait clock) or at the end; one `run.planned` (spec's) after issue-1:10, so none between
issue-1:9 and issue-1:10; the runs are `spec`, then `code`.
