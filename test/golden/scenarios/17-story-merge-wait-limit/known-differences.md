# Known differences: 17-story-merge-wait-limit

No output line differs from GOLDENS.md scenario 17; nothing is tolerated.

## notes

The paper writes `$ flaiwheel tick       (4 days later)`: prose, not output. The expected file has the literal command
line `$ flaiwheel tick` (the `advance: 4d` step before it moves `FLAIWHEEL_NOW`). Verdict: paper annotation, no
behaviour difference.

The steps "as story-happy up to `waiting merged for world`" are written from GOLDENS 1's paper lines, its `status`,
`approve issue-1 ready-approved` and mark-ready tick included.

## facts

"the approved escalation restarts the wait clock (another advance: 2d and tick would not escalate again)": an
`advance: 2d` is played before the paper's tick after the approval, so that tick runs 6 days after the `waiting` at
issue-1:34 and 2 days after the approval; it prints `nothing to do` and the journal still has one `escalated`. This
adds no transcript block. "waiting.md lists the world wait for PR #1 under waits on the world": facts after the
mark-ready tick and after the approval (`# Waiting on the world`, `PR #1`).
