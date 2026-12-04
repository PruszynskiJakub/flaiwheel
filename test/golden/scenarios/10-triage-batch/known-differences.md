# Known differences: 10-triage-batch

No output line differs from GOLDENS.md scenario 10; nothing is tolerated.

## notes

GOLDENS 10 prints only part of issue-1-r1's output: after `recorded outcome accept (issue-1:5)` it leaves out the
reply's news line, and after `$ flaiwheel end ok` the reply and `[agent issue-1-r1 exited 0]`. "How to read this"
says a scripted agent's output is mostly left out, so the expected file marks both places with `  | …` (agent output
only), as the other scenarios do (NOTES.md, Golden runner). Every journal line matches the paper.

## facts

The paper's facts are asserted directly: issue #1 has labels `triage:accept` and one comment, #2 `triage:wont-fix`
(`issue` facts on the local tracker); no journal for issue #3. Also: one `outcome.recorded` for issue-1, one label
`door.finished` each for issue-1 and issue-2, runs decider/decider, `waiting.md` empty.
