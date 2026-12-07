# Known differences: 15-home-policy-migrations

No output line differs from GOLDENS.md scenario 15; nothing is tolerated.

## notes

The `explain` block is GOLDENS 15's, byte for byte. The paper's `…  as story-happy up to the review` is kept as
written: it stands for the rest of the first tick, the spec approval and the next two ticks (not literally
story-happy: `issue.started` pins 13 goals and the coder also commits `migrations/001.sql`). The PR body's writer's
output, which the paper leaves out, is marked `  | …`. `…  both approved; mark-ready` stands for the two approvals,
the last tick and the closing `explain --paths src/x.ts` block.

## facts

"migration-approved was not asked before the review and the PR body held": after the review's tick one `waiting`
(spec-approved) and `waiting.md` lacks it. "waiting.md lists both approvals": after the PR body's tick. "with
`--paths src/x.ts`, explain shows migration-approved as off (`if paths(migrations/**) ✗`), and ready still lists
it": `explain-src.txt`. Also: runs spec, code, review, description; the PR's diff has `migrations/001.sql` and
`ok.txt`; one PR, open; three `door.requested`.
