# Known differences: 16-story-policy-pinned

No output line differs from GOLDENS.md scenario 16; nothing is tolerated.

## notes

The steps "as story-happy up to `waiting ready-approved`" are written from GOLDENS 1's paper lines (ticks 1-4 and the spec approval). The paper leaves the second judge's output out; the expected file has `  | …` there.

## facts

"the tick after the edit changed nothing": the journal still has 25 entries. "no goal that held was produced again": runs are writer, builder, judge, judge; 5 `evidence` entries; 2 `door.requested`; one PR, open. "ready-approved is still the one wait at D1": 2 `waiting` entries in all (no new ask after the migration), waiting.md names ready-approved only.
