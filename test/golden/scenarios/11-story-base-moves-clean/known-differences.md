# Known differences: 11-story-base-moves-clean

No output line differs from GOLDENS.md scenario 11; nothing is tolerated.

## notes

The steps "as story-happy up to `waiting ready-approved`" are written from GOLDENS 1's paper lines (its ticks 1 to 5
and the spec approval; story-happy's `status` comes after that point, so it is not played). Ids are numbered by first
appearance in the printed output (SPEC §15): the pushed base commit is `C1`, the merged tree `T2`. The status block's
leading and trailing `…` are written out as the rows they stand for, as story-happy's status prints them (header,
blank line, `spec`, `spec-approved`; `ready`, `merged`), none of which the base move changes.

## facts

Asserted: runs spec, code, review, description only (no agent after the base moved); two `waiting` entries
(spec-approved, ready-approved at D1: not asked again); two `evidence tests` (T1, T2); one PR, open.
