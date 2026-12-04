# Known differences: 11-story-base-moves-clean

No output line differs from GOLDENS.md scenario 11; nothing is tolerated.

## notes

Ids are numbered by first appearance in the printed output (SPEC §15, amended): the pushed base commit is `C1` and
the merged tree `T2`. The status block's leading and trailing `…` are written out as the rows they stand for, as
story-happy's status (GOLDENS 1) prints them: the header, a blank line, `spec` and `spec-approved` before, `ready`
and `merged` after, none of which the base move changes. A gap at either end would swallow the program's `code` to
`up-to-date` rows, leaving them unchecked.

## facts

All asserted: no agent run after the base moved (runs writer, builder, judge); two `waiting` entries in all
(spec-approved, and ready-approved at D1, not asked again); two `evidence tests` entries (at T1 and at the merged
tree T2) among five `evidence` entries (spec, tests, code, review, tests); one PR, open.
