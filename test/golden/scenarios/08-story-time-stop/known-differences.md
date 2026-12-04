# Known differences: 08-story-time-stop

No output line differs from GOLDENS.md scenario 8; nothing is tolerated.

## facts

The paper's facts say "`waiting.md` named the escalation after tick 1". Counting ticks as GOLDENS 1 does ("named `ready-approved` after tick 4" is the fourth tick overall), tick 1 is the writer's tick, after which only `spec-approved` waits; the escalation is written by the second tick (the first after the spec approval, the first tick the paper prints here). The scenario asserts both: after tick 1 `waiting.md` names `spec-approved` and not the escalation, and after tick 2 it names the escalation. Verdict: paper error in the tick number (suggest "after tick 2", or "after the tick that stops the run"). See NOTES.md, Golden deviations.
