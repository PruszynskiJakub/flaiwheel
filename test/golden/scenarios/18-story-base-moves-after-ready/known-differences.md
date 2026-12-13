# Known differences: 18-story-base-moves-after-ready

No output line differs from GOLDENS.md scenario 18; nothing is tolerated.

## notes

The steps "as story-happy up to `waiting merged for world`" are GOLDENS 1's ticks 1 to 5, the spec approval, the
`ready-approved` approval and the tick that marks the PR ready (story-happy's `status` is not played). Ids are
numbered by first appearance in the printed output (SPEC §15): the pushed base commit is `C1`, the merged tree `T2`.

## facts

Asserted: runs spec, code, review, description only (no agent after the base moved); one `waiting` for
ready-approved (not asked again); three `action.finished` for ready (ready/1, undo-1, ready/2: ready, draft, ready);
two `evidence tests` (T1, T2); one PR, open.
