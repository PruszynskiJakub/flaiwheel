# Known differences: 14-story-spec-rejected

No output line differs from GOLDENS.md scenario 14; nothing is tolerated.

## notes

The paper's transcript starts at the reject; the first tick (a step in the paper's list) is written from GOLDENS 1's first tick, which it is (the reject is issue-1:9 at spec H1). The paper leaves the second writer's output out entirely; the expected file has `  | …` there, per GOLDENS "most of it is left out here".

## facts

"status shows rework 0 of 2": an owner `status` after the last tick, compared with status.txt (`…rework 0 of 2…`). "the writer's brief carries the owner's note": the second writer script appends to spec.md only if `grep` finds the note in `$FLAIWHEEL_BRIEF`, so without the note the spec hash would stay H1 and the transcript's `text H2` line would fail.
