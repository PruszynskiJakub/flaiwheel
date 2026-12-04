# Known differences: 11-story-base-moves-clean

## transcript.txt
- `issue-1:26 world observed base main C2`
+ `issue-1:26 world observed base main C1`
- `issue-1:28 runtime door.finished update-branch issue-1/up-to-date/2 ok · merged C2, branch at T3`
- `issue-1:29 world observed branch story/issue-1 · D1 T3`
- `issue-1:30 runtime evidence tests ok · tree T3`
+ `issue-1:28 runtime door.finished update-branch issue-1/up-to-date/2 ok · merged C1, branch at T2`
+ `issue-1:29 world observed branch story/issue-1 · D1 T2`
+ `issue-1:30 runtime evidence tests ok · tree T2`
- `issue-1:32 runtime door.finished open-pr issue-1/pr/2 ok · PR #1 already at T3`
+ `issue-1:32 runtime door.finished open-pr issue-1/pr/2 ok · PR #1 already at T2`
- `  code            ✓ builder issue-1-r2 · D1 T3 (branch updated)`
- `  tests           ✓ tests at T3`
+ `  code            ✓ builder issue-1-r2 · D1 T2 (branch updated)`
+ `  tests           ✓ tests at T2`
- `  pr              ✓ PR #1 (draft) at T3`
- `  up-to-date      ✓ contains main C2`
+ `  pr              ✓ PR #1 (draft) at T2`
+ `  up-to-date      ✓ contains main C1`

Verdict: paper error (id numbering). The only real difference is the numbers. The paper writes `C2` for the pushed
base commit and `T3` for the merged branch tree. Its numbering counts ids it never prints: C1 is the builder's
commit and T2 is the pushed base commit's tree. SPEC §15 numbers ids "in order of first appearance", and the runner
names ids by first appearance in the printed output, so the program's lines read `C1` and `T2`.

Both blocks show this as `-`/`+` pairs; the program's lines are, with the same `C2→C1`, `T3→T2` renaming, word for
word the paper's. The status block's leading and trailing `…` are written out as the rows they stand for, as story-happy's
status (GOLDENS 1) prints them: the header, a blank line, `spec` and `spec-approved` before, `ready` and `merged`
after, none of which the base move changes. A gap at either end would swallow the program's `code` to `up-to-date`
rows (and pair the paper's with nothing), leaving them unchecked. Apart from the
numbers, every kind, seq, key and summary matches the paper. Suggest GOLDENS 11 number by first appearance (`C1`,
`T2`), or SPEC §15 say that unprinted ids are counted.

## facts

All asserted: no agent run after the base moved (runs writer, builder, judge); two `waiting` entries in all
(spec-approved, and ready-approved at D1, not asked again); five `evidence` entries (spec, tests at T1, code,
review, tests at the merged tree), so tests ran at T1 and at the merged tree; one PR, open.
