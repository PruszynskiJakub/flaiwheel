# Known differences: 12-story-base-moves-conflict

No output line differs from GOLDENS.md scenario 12; nothing is tolerated.

## notes

The steps "as story-happy up to `waiting ready-approved`" are written from GOLDENS 1's paper lines. The paper prints
issue-1-r5's script output up to `commit "merge main"` and then `…`; issue-1-r6's and issue-1-r7's output is marked
`  | …` (agent output the paper leaves out). The paper's step list ends with `owner: status issue-1` but its
transcript shows no status block; the expected file has `$ flaiwheel status issue-1` followed by `…`. The second
`description` script writes a different `pr.md`, so its hash is the paper's new `H3`.

## facts

Asserted: three `waiting` entries (spec-approved, ready-approved at D1, at D2); `waiting.md` names ready-approved at
D2 and lacks D1, written with the raw patch ids since the `waiting-md` fact isn't normalised (a patch id depends only
on the diff's content: D1 adds `ok.txt` = `ok`, D2 is `ko` → `ok`; if the diff id's computation changes, these two
ids are re-read from a run, not guessed); runs spec, code, review, description, code, review, description; one PR,
open; one `evidence tests`; the remote's `story/issue-1` is at the local head, a merge commit containing `main`.
