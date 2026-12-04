# Known differences: 01-story-happy

No output line differs from GOLDENS.md scenario 1; nothing is tolerated.

## facts

The paper's facts say "four agent runs (writer, builder, judge, nothing else)". The list names three, and the paper's own transcript starts three runs (issue-1-r1 writer, issue-1-r2 builder, issue-1-r3 judge). Verdict: paper error in the count; the `runs` fact in scenario.json asserts the list (writer, builder, judge). See NOTES.md, Golden deviations.
