# Known differences: 22-story-swapped-to-hotfix

No output line differs from GOLDENS.md scenario 22; nothing is tolerated.

## notes

The paper was corrected against this scenario (2026-12-16): it showed the review's evidence as issue-1:41 in the swap's
tick, but the swap's tick ends with the review planned (issue-1:41), as every code run's tick does; review runs on the
next tick and its evidence is issue-1:45. The steps gained the second tick and the paper now shows the `status` the
steps already had. The third `code` script writes `NEWLINE.md` with new text and commits "fix F1 again": the second
script's text again would leave nothing to commit. "Up to `waiting escalation for owner`" is scenario 4's tick,
approve and four ticks (its fifth prints `nothing to do`).

## facts

Asserted: `waiting.md` names the escalation before the swap, and neither the escalation nor `spec-approved` after it;
one `decided` (spec-approved's: the swap writes none), one `escalated` (the rework count started again), one
`policy.swapped`; two `waiting` entries (nothing new asked); the runs `spec`, then code and review three times (spec is
not redone); the third review resolves F1. `status` shows no escalation row and no spec rows; review was planned
`stale (code changed: D2 → D3)`, so its evidence was kept by goal name until the new code.
